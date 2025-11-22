import React from 'react';
import { DeviceType, SmartDevice } from '../types';
import { Lightbulb, Thermometer, Lock, Power, Sun } from 'lucide-react';

interface DeviceCardProps {
  device: SmartDevice;
  onToggle: (id: string) => void;
}

const DeviceCard: React.FC<DeviceCardProps> = ({ device, onToggle }) => {
  const getIcon = () => {
    switch (device.type) {
      case DeviceType.LIGHT:
        return <Lightbulb className={`w-6 h-6 ${device.isOn ? 'text-yellow-400' : 'text-slate-400'}`} />;
      case DeviceType.THERMOSTAT:
        return <Thermometer className={`w-6 h-6 ${device.isOn ? 'text-orange-400' : 'text-slate-400'}`} />;
      case DeviceType.LOCK:
        return <Lock className={`w-6 h-6 ${device.locked ? 'text-red-400' : 'text-emerald-400'}`} />;
      case DeviceType.SWITCH:
      default:
        return <Power className={`w-6 h-6 ${device.isOn ? 'text-green-400' : 'text-slate-400'}`} />;
    }
  };

  const getStatusText = () => {
    if (device.type === DeviceType.THERMOSTAT) {
      return `${device.temperature}°C`;
    }
    if (device.type === DeviceType.LOCK) {
      return device.locked ? 'Locked' : 'Unlocked';
    }
    if (device.type === DeviceType.LIGHT && device.isOn) {
      return `On • ${device.brightness}%`;
    }
    return device.isOn ? 'On' : 'Off';
  };

  return (
    <div className="bg-slate-800/50 backdrop-blur-sm border border-slate-700 rounded-xl p-4 flex flex-col gap-3 shadow-lg transition-all hover:border-slate-500">
      <div className="flex justify-between items-start">
        <div className="p-2 bg-slate-700/50 rounded-lg">
          {getIcon()}
        </div>
        <button
          onClick={() => onToggle(device.id)}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${
            (device.type === DeviceType.LOCK ? !device.locked : device.isOn) ? 'bg-blue-600' : 'bg-slate-600'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
              (device.type === DeviceType.LOCK ? !device.locked : device.isOn) ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>
      
      <div>
        <h3 className="font-semibold text-slate-100 text-lg">{device.name}</h3>
        <p className="text-slate-400 text-sm">{getStatusText()}</p>
      </div>

      {/* Sliders/Controls based on type */}
      {device.type === DeviceType.LIGHT && device.isOn && (
        <div className="mt-2">
           <div className="flex items-center gap-2">
             <Sun className="w-3 h-3 text-slate-500" />
             <div className="h-1.5 w-full bg-slate-700 rounded-full overflow-hidden">
               <div 
                 className="h-full bg-yellow-400/70" 
                 style={{ width: `${device.brightness || 0}%` }}
               />
             </div>
           </div>
        </div>
      )}
    </div>
  );
};

export default DeviceCard;