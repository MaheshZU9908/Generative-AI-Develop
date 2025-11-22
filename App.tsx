import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality, FunctionDeclaration, Type } from '@google/genai';
import { Mic, MicOff, Power, Settings, Activity, MessageSquare } from 'lucide-react';
import { SmartDevice, DeviceType, LogEntry } from './types';
import DeviceCard from './components/DeviceCard';
import Visualizer from './components/Visualizer';
import { createBlob, decode, decodeAudioData } from './utils/audioUtils';

// --- Initial Device State ---
const INITIAL_DEVICES: SmartDevice[] = [
  { id: '1', name: 'Living Room Lights', type: DeviceType.LIGHT, isOn: false, brightness: 80 },
  { id: '2', name: 'Thermostat', type: DeviceType.THERMOSTAT, isOn: true, temperature: 21 },
  { id: '3', name: 'Front Door Lock', type: DeviceType.LOCK, isOn: true, locked: true },
  { id: '4', name: 'Kitchen Fan', type: DeviceType.SWITCH, isOn: false },
];

// --- Function Declarations for Gemini ---
const controlDeviceTool: FunctionDeclaration = {
  name: 'controlDevice',
  description: 'Control a smart home device. Turn on/off, set brightness, set temperature, or lock/unlock.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      deviceId: { type: Type.STRING, description: 'The ID of the device (e.g., "1" for Living Room, "2" for Thermostat, "3" for Front Door, "4" for Kitchen Fan).' },
      action: { type: Type.STRING, description: 'The action to perform: "turnOn", "turnOff", "setBrightness", "setTemperature", "lock", "unlock".' },
      value: { type: Type.NUMBER, description: 'The value for brightness (0-100) or temperature (Celsius).' }
    },
    required: ['deviceId', 'action']
  }
};

const getDeviceStatusTool: FunctionDeclaration = {
  name: 'getDeviceStatus',
  description: 'Get the current status of all devices in the house.',
  parameters: {
    type: Type.OBJECT,
    properties: {},
  }
};

export default function App() {
  const [devices, setDevices] = useState<SmartDevice[]>(INITIAL_DEVICES);
  const [isConnected, setIsConnected] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false); 
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [volume, setVolume] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState("");

  // Audio Context Refs
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionPromiseRef = useRef<Promise<any> | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const logsRef = useRef<HTMLDivElement>(null);

  // Auto-scroll logs
  useEffect(() => {
    if (logsRef.current) {
      logsRef.current.scrollTop = logsRef.current.scrollHeight;
    }
  }, [logs, liveTranscript]);

  // --- Helper: Add Log ---
  const addLog = (source: 'system' | 'user' | 'assistant', text: string) => {
    setLogs(prev => [...prev, { id: Date.now().toString(), timestamp: new Date(), source, text }].slice(-50)); // Keep last 50
  };

  // --- Helper: Update Device ---
  const handleDeviceUpdate = (deviceId: string, updates: Partial<SmartDevice>) => {
    setDevices(prev => prev.map(d => {
      if (d.id === deviceId) {
        return { ...d, ...updates };
      }
      return d;
    }));
  };

  // --- Helper: Manual Toggle ---
  const toggleDevice = (id: string) => {
    const device = devices.find(d => d.id === id);
    if (device) {
      if (device.type === DeviceType.LOCK) {
        handleDeviceUpdate(id, { locked: !device.locked });
      } else {
        handleDeviceUpdate(id, { isOn: !device.isOn });
      }
    }
  };

  // --- Gemini Live Connection ---
  const connectToGemini = async () => {
    if (!process.env.API_KEY) {
      alert("API_KEY is missing from environment variables.");
      return;
    }

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

      // Initialize Audio Contexts
      inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

      // Get Microphone Stream
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }});
      streamRef.current = stream;

      // Helper to process audio input for visualization
      const audioCtx = inputAudioContextRef.current;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const checkVolume = () => {
        if (!isConnected) return;
        analyser.getByteFrequencyData(dataArray);
        const avg = dataArray.reduce((a, b) => a + b) / dataArray.length;
        setVolume(avg / 255); // Normalize 0-1
        requestAnimationFrame(checkVolume);
      };

      // Transcription Buffers (Mutable to persist across callbacks)
      let currentInputTranscription = '';
      let currentOutputTranscription = '';

      // Establish Live Connection
      const config = {
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {}, // Enable STT
          outputAudioTranscription: {}, // Enable TTS Text
          tools: [{ functionDeclarations: [controlDeviceTool, getDeviceStatusTool] }],
          systemInstruction: `You are a helpful, intelligent home automation assistant named Jarvis. 
          You can control lights, thermostats, and locks. 
          When asked to change a device, use the controlDevice tool. 
          When asked about status, use getDeviceStatus.
          Keep your audio responses concise, witty, and professional.
          The current devices are: ${JSON.stringify(devices.map(d => ({id: d.id, name: d.name, type: d.type})))}.
          `,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
          },
        },
      };

      const sessionPromise = ai.live.connect({
        ...config,
        callbacks: {
          onopen: () => {
            setIsConnected(true);
            addLog('system', 'Voice Assistant Connected');
            
            // --- Start Input Streaming ---
            const scriptProcessor = inputAudioContextRef.current!.createScriptProcessor(4096, 1, 1);
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const pcmBlob = createBlob(inputData);
              sessionPromise.then(session => session.sendRealtimeInput({ media: pcmBlob }));
            };
            
            const micSource = inputAudioContextRef.current!.createMediaStreamSource(stream);
            micSource.connect(scriptProcessor);
            scriptProcessor.connect(inputAudioContextRef.current!.destination);
            
            checkVolume(); // Start visualizer
          },
          onmessage: async (msg: LiveServerMessage) => {
            // 1. Handle Transcription (STT & TTS Text)
            if (msg.serverContent?.inputTranscription) {
              const text = msg.serverContent.inputTranscription.text;
              currentInputTranscription += text;
              setLiveTranscript(`User: ${currentInputTranscription}`);
            }
            
            if (msg.serverContent?.outputTranscription) {
              const text = msg.serverContent.outputTranscription.text;
              currentOutputTranscription += text;
              setLiveTranscript(`Assistant: ${currentOutputTranscription}`);
            }

            if (msg.serverContent?.turnComplete) {
              // Commit transcripts to log history
              if (currentInputTranscription.trim()) {
                addLog('user', currentInputTranscription.trim());
              }
              if (currentOutputTranscription.trim()) {
                addLog('assistant', currentOutputTranscription.trim());
              }
              currentInputTranscription = '';
              currentOutputTranscription = '';
              setLiveTranscript("");
            }

            // 2. Handle Function Calls
            if (msg.toolCall) {
               for (const fc of msg.toolCall.functionCalls) {
                 addLog('system', `Executing: ${fc.name} ${JSON.stringify(fc.args)}`);
                 let result = { result: 'ok' };
                 
                 if (fc.name === 'controlDevice') {
                    const { deviceId, action, value } = fc.args as any;
                    const device = devices.find(d => d.id === deviceId);
                    
                    if (device) {
                        if (action === 'turnOn') handleDeviceUpdate(deviceId, { isOn: true });
                        else if (action === 'turnOff') handleDeviceUpdate(deviceId, { isOn: false });
                        else if (action === 'lock') handleDeviceUpdate(deviceId, { locked: true });
                        else if (action === 'unlock') handleDeviceUpdate(deviceId, { locked: false });
                        else if (action === 'setBrightness') handleDeviceUpdate(deviceId, { brightness: value });
                        else if (action === 'setTemperature') handleDeviceUpdate(deviceId, { temperature: value });
                        result = { result: `Device ${device.name} updated.` };
                    } else {
                        result = { result: 'Device not found.' };
                    }
                 } else if (fc.name === 'getDeviceStatus') {
                     result = { result: "Command executed successfully on the dashboard." };
                 }

                 sessionPromise.then(session => session.sendToolResponse({
                   functionResponses: {
                     id: fc.id,
                     name: fc.name,
                     response: result
                   }
                 }));
               }
            }

            // 3. Handle Audio Output
            const audioData = msg.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (audioData && outputAudioContextRef.current) {
              const ctx = outputAudioContextRef.current;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              
              const audioBuffer = await decodeAudioData(
                decode(audioData),
                ctx,
                24000,
                1
              );
              
              const source = ctx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(ctx.destination);
              
              source.addEventListener('ended', () => {
                sourcesRef.current.delete(source);
                if (sourcesRef.current.size === 0) {
                   setIsSpeaking(false);
                }
              });
              
              source.start(nextStartTimeRef.current);
              setIsSpeaking(true);
              nextStartTimeRef.current += audioBuffer.duration;
              sourcesRef.current.add(source);
            }
          },
          onclose: () => {
            setIsConnected(false);
            addLog('system', 'Disconnected');
          },
          onerror: (err) => {
            console.error(err);
            addLog('system', 'Connection Error');
            setIsConnected(false);
          }
        }
      });
      sessionPromiseRef.current = sessionPromise;

    } catch (error) {
      console.error("Connection failed", error);
      addLog('system', 'Failed to initialize Gemini Live');
    }
  };

  const disconnectFromGemini = () => {
    setIsConnected(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (inputAudioContextRef.current) {
      inputAudioContextRef.current.close();
    }
    if (outputAudioContextRef.current) {
      outputAudioContextRef.current.close();
    }
    addLog('system', 'Microphone off');
    setLiveTranscript("");
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-200 font-sans selection:bg-blue-500/30">
      {/* Header */}
      <header className="bg-slate-900/80 backdrop-blur-md border-b border-slate-800 sticky top-0 z-50">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-600 rounded-lg shadow-lg shadow-blue-900/20">
              <Activity className="w-5 h-5 text-white" />
            </div>
            <h1 className="text-xl font-bold bg-gradient-to-r from-blue-400 to-purple-400 bg-clip-text text-transparent">
              Voice Assistant
            </h1>
          </div>
          
          <div className="flex items-center gap-4">
            <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium ${isConnected ? 'bg-green-500/10 text-green-400 border border-green-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'}`}>
              <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`} />
              {isConnected ? 'LIVE' : 'OFFLINE'}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 md:p-8 space-y-8">
        
        {/* Voice Control Section */}
        <section className="flex flex-col items-center justify-center py-10 relative">
          <div className="relative z-10">
             <Visualizer isActive={isConnected} volume={volume} />
          </div>
          
          {/* Live Transcript Bubble */}
          <div className="h-8 mt-4 min-w-[300px] text-center">
            {liveTranscript && (
              <span className="inline-block px-4 py-1 bg-slate-800/80 rounded-full text-sm text-slate-300 animate-pulse border border-slate-700">
                {liveTranscript}
              </span>
            )}
          </div>
          
          <div className="mt-4 flex flex-col items-center gap-4">
             {!isConnected ? (
               <button 
                 onClick={connectToGemini}
                 className="group relative inline-flex items-center justify-center px-8 py-4 text-lg font-bold text-white transition-all duration-200 bg-blue-600 rounded-full hover:bg-blue-500 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-600 focus:ring-offset-slate-900"
               >
                 <Mic className="w-6 h-6 mr-2" />
                 Start Listening
                 <div className="absolute inset-0 rounded-full ring-4 ring-white/20 group-hover:ring-white/40 transition-all" />
               </button>
             ) : (
                <button 
                 onClick={disconnectFromGemini}
                 className="inline-flex items-center justify-center px-8 py-4 text-lg font-bold text-slate-300 transition-all duration-200 bg-slate-800 border border-slate-700 rounded-full hover:bg-slate-700 hover:text-white focus:outline-none"
               >
                 <MicOff className="w-6 h-6 mr-2" />
                 Stop Session
               </button>
             )}
             <p className="text-sm text-slate-500 mt-2">
               {isConnected ? "Speaking..." : "Tap to start voice assistant"}
             </p>
          </div>
        </section>

        {/* Smart Home Grid */}
        <section>
          <div className="flex items-center gap-2 mb-6">
            <Power className="w-5 h-5 text-blue-400" />
            <h2 className="text-lg font-semibold text-slate-200">Smart Devices</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {devices.map(device => (
              <DeviceCard key={device.id} device={device} onToggle={toggleDevice} />
            ))}
          </div>
        </section>

        {/* Conversation & System Logs */}
        <section className="bg-slate-950 rounded-xl border border-slate-800 overflow-hidden shadow-xl">
          <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/50">
             <div className="flex items-center gap-2">
               <MessageSquare className="w-4 h-4 text-blue-400" />
               <h3 className="text-sm font-medium text-slate-200">Conversation History</h3>
             </div>
             <Settings className="w-4 h-4 text-slate-600" />
          </div>
          <div 
            ref={logsRef}
            className="h-64 overflow-y-auto p-4 space-y-4 bg-slate-950/50 scroll-smooth"
          >
            {logs.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center text-slate-600 italic text-sm">
                <p>No conversation history.</p>
                <p className="text-xs opacity-50 mt-1">Transcripts will appear here.</p>
              </div>
            )}
            {logs.map((log, idx) => (
              <div key={log.id + idx} className={`flex flex-col ${
                log.source === 'user' ? 'items-end' : 'items-start'
              }`}>
                <div className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                  log.source === 'user' 
                    ? 'bg-blue-600 text-white rounded-tr-none' 
                    : log.source === 'assistant'
                    ? 'bg-slate-800 text-slate-200 rounded-tl-none border border-slate-700'
                    : 'bg-transparent text-slate-500 text-xs w-full text-center italic my-1'
                }`}>
                  {log.source !== 'system' && log.text}
                  {log.source === 'system' && (
                    <span>[System: {log.text}]</span>
                  )}
                </div>
                {log.source !== 'system' && (
                  <span className="text-[10px] text-slate-600 mt-1 px-1">
                    {log.source === 'user' ? 'You' : 'Assistant'} • {log.timestamp.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', second:'2-digit'})}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}