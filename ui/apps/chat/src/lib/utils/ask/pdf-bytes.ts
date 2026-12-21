/** The bytes of an answer that was asked for already. */
export async function bytesOfResponse(response: Response): Promise<ArrayBuffer> {
	if (!response.ok) throw new Error(`The PDF could not be read (${response.status}).`);

	return response.arrayBuffer();
}
