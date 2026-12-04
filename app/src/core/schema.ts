export const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const text = (v: unknown, max = 256): v is string => typeof v === 'string' && v.length <= max;
export const integer = (v: unknown, min = 0, max = 1_000_000): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
export const timestamp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 8.64e15;
export const mapName = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9_]{2,64}$/i.test(v);
export const optionalBoolean = (v: unknown) => v === undefined || typeof v === 'boolean';
