/** A PDF file read from its address as bytes (a file in Margin shown in the side panel). */
export async function bytesFromUrl(url: string): Promise<ArrayBuffer> {
	return bytesOfResponse(await fetch(url, { signal: AbortSignal.timeout(30_000) }));
}

/** The bytes of an answer that was asked for already. */
export async function bytesOfResponse(response: Response): Promise<ArrayBuffer> {
	if (!response.ok) throw new Error(`The PDF could not be read (${response.status}).`);

	return response.arrayBuffer();
}
