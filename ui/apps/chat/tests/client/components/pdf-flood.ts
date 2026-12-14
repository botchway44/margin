// one tiny file: 20,200 one-letter runs on a single page, made here (no big fixture in the repo)
export function flood(n: number): ArrayBuffer {
	const body = Array.from({ length: n }, (_, i) => `BT /F1 1 Tf ${10 + (i % 7) * 60} ${10 + i * 0.03} Td (a) Tj ET`).join('\n');
	const objs = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	];
	let out = '%PDF-1.4\n';
	const at: number[] = [];

	objs.forEach((o, i) => {
		at.push(out.length);
		out += `${i + 1} 0 obj\n${o}\nendobj\n`;
	});
	const xref = out.length;

	out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

	return new TextEncoder().encode(out).buffer;
}
