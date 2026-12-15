import type { StageGroupRole } from '../types';

export const roles = ['truss', 'wings', 'center', 'floor', 'rim', 'ambient'] as const;
export const groups: Record<StageGroupRole, string> = {
  truss: 'Overhead',
  wings: 'Side towers',
  center: 'Center stage',
  floor: 'Footlights',
  rim: 'Backline',
  ambient: 'Ambient',
};
