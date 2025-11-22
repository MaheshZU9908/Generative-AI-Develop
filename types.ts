export enum DeviceType {
  LIGHT = 'LIGHT',
  THERMOSTAT = 'THERMOSTAT',
  LOCK = 'LOCK',
  SWITCH = 'SWITCH'
}

export interface SmartDevice {
  id: string;
  name: string;
  type: DeviceType;
  isOn: boolean;
  // Optional properties based on type
  brightness?: number; // 0-100 for lights
  temperature?: number; // Celsius for thermostat
  color?: string; // Hex or name
  locked?: boolean;
}

export interface LogEntry {
  id: string;
  timestamp: Date;
  source: 'user' | 'assistant' | 'system';
  text: string;
}

export type DeviceUpdateHandler = (deviceId: string, updates: Partial<SmartDevice>) => void;