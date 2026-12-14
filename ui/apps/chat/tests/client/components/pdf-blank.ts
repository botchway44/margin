// a tiny PDF of blank pages of any size, made here (no fixture in the repo)
/** A PDF of `pages` blank pages of the given size. */
export function blankPdf(pages: number, size = 200): File {
	const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(' ');
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
		...Array.from({ length: pages }, () => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size} ${size}] >>`)
	];

	let body = '%PDF-1.4\n';

	const offsets: number[] = [];

	objects.forEach((object, i) => {
		offsets.push(body.length);
		body += `${i + 1} 0 obj\n${object}\nendobj\n`;
	});

	const xref = body.length;
	const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`);

	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries.join('')}`;
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

	return new File([body], 'blank.pdf', { type: 'application/pdf' });
}
