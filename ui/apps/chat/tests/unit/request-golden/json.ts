// Reading JSON without casts: parse once, then narrow what the code needs with these guards.
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export function parseJson(text: string): Json {
	return JSON.parse(text);
}

export function asObject(value: Json | undefined): { [key: string]: Json } | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}

export function asString(value: Json | undefined): string | null {
	return typeof value === 'string' ? value : null;
}

export function asStrings(value: Json | undefined): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}
