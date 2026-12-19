/** A PDF file read from its address as bytes (a file in Margin shown in the side panel). */
export async function bytesFromUrl(url: string): Promise<ArrayBuffer> {
	const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });

	if (!response.ok) throw new Error(`The PDF could not be read (${response.status}).`);

	return response.arrayBuffer();
}
