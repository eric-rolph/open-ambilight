import { goboWheels } from './goboSlots';
import { nativeLanes } from './nativeFrame';

// This shared vocabulary must be available before show and tracking validation initialize.
export const attributes = ['level', 'color', 'pan', 'tilt', 'zoom', 'gobo', ...goboWheels, ...nativeLanes, 'iris', 'frost'] as const;
