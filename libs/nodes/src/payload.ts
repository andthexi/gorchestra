export function payloadFits(value: unknown): boolean {
	const json = JSON.stringify(value)
	return json === undefined || new TextEncoder().encode(json).byteLength <= 1_048_576
}
