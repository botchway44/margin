import {
	getFileTypeByExtension,
	getFileTypeCategory,
	getFileTypeCategoryByExtension,
	isFileTypeSupported
} from '#lib/utils/file-type.ts';
import { getFileTypeLabel } from '#lib/utils/file-preview.ts';
import { describe, expect, it } from 'vitest';

describe('getFileTypeCategory', () => {
	it('maps image mime types to the IMAGE category', () => {
		expect(getFileTypeCategory('image/jpeg')).toBe('image');
		expect(getFileTypeCategory('image/png')).toBe('image');
		expect(getFileTypeCategory('image/gif')).toBe('image');
		expect(getFileTypeCategory('image/webp')).toBe('image');
		expect(getFileTypeCategory('image/svg+xml')).toBe('image');
		expect(getFileTypeCategory('image/heic')).toBe('image');
		expect(getFileTypeCategory('image/heif')).toBe('image');
	});

	it('maps audio mime types to the AUDIO category', () => {
		expect(getFileTypeCategory('audio/mpeg')).toBe('audio');
		expect(getFileTypeCategory('audio/mp3')).toBe('audio');
		expect(getFileTypeCategory('audio/mp4')).toBe('audio');
		expect(getFileTypeCategory('audio/ogg')).toBe('audio');
		expect(getFileTypeCategory('audio/wav')).toBe('audio');
		expect(getFileTypeCategory('audio/wave')).toBe('audio');
		expect(getFileTypeCategory('audio/x-wav')).toBe('audio');
		expect(getFileTypeCategory('audio/x-wave')).toBe('audio');
		expect(getFileTypeCategory('audio/vnd.wave')).toBe('audio');
		expect(getFileTypeCategory('audio/x-pn-wav')).toBe('audio');
		expect(getFileTypeCategory('audio/webm')).toBe('audio');
		expect(getFileTypeCategory('audio/webm;codecs=opus')).toBe('audio');
	});

	it('maps video mime types to the VIDEO category', () => {
		expect(getFileTypeCategory('video/mp4')).toBe('video');
		expect(getFileTypeCategory('video/ogg')).toBe('video');
		expect(getFileTypeCategory('video/webm')).toBe('video');
	});

	it('maps the pdf mime type to the PDF category', () => {
		expect(getFileTypeCategory('application/pdf')).toBe('pdf');
	});

	it('maps text-like mime types to the TEXT category', () => {
		expect(getFileTypeCategory('text/plain')).toBe('text');
		expect(getFileTypeCategory('text/markdown')).toBe('text');
		expect(getFileTypeCategory('text/javascript')).toBe('text');
		expect(getFileTypeCategory('application/javascript')).toBe('text');
		expect(getFileTypeCategory('text/typescript')).toBe('text');
		expect(getFileTypeCategory('text/tsx')).toBe('text');
		expect(getFileTypeCategory('text/css')).toBe('text');
		expect(getFileTypeCategory('text/html')).toBe('text');
		expect(getFileTypeCategory('application/json')).toBe('text');
		expect(getFileTypeCategory('text/xml')).toBe('text');
		expect(getFileTypeCategory('application/xml')).toBe('text');
		expect(getFileTypeCategory('text/yaml')).toBe('text');
		expect(getFileTypeCategory('application/yaml')).toBe('text');
		expect(getFileTypeCategory('text/csv')).toBe('text');
		expect(getFileTypeCategory('text/x-python')).toBe('text');
		expect(getFileTypeCategory('text/x-rust')).toBe('text');
		expect(getFileTypeCategory('text/x-shellscript')).toBe('text');
		expect(getFileTypeCategory('application/x-latex')).toBe('text');
		expect(getFileTypeCategory('application/x-tex')).toBe('text');
	});

	it('normalizes case and surrounding whitespace before matching', () => {
		expect(getFileTypeCategory('  IMAGE/PNG  ')).toBe('image');
		expect(getFileTypeCategory('Application/PDF')).toBe('pdf');
		expect(getFileTypeCategory('\ttext/plain\n')).toBe('text');
	});

	it('returns null for empty, unknown and malformed mime types', () => {
		expect(getFileTypeCategory('')).toBeNull();
		expect(getFileTypeCategory('   ')).toBeNull();
		expect(getFileTypeCategory('application/octet-stream')).toBeNull();
		expect(getFileTypeCategory('application/zip')).toBeNull();
		expect(getFileTypeCategory('not a mime type')).toBeNull();
		expect(getFileTypeCategory('image')).toBeNull();
		expect(getFileTypeCategory('image/')).toBeNull();
		expect(getFileTypeCategory('/png')).toBeNull();
	});
});

describe('getFileTypeCategoryByExtension', () => {
	it('maps image extensions to the IMAGE category', () => {
		expect(getFileTypeCategoryByExtension('photo.jpg')).toBe('image');
		expect(getFileTypeCategoryByExtension('photo.jpeg')).toBe('image');
		expect(getFileTypeCategoryByExtension('photo.png')).toBe('image');
		expect(getFileTypeCategoryByExtension('photo.gif')).toBe('image');
		expect(getFileTypeCategoryByExtension('photo.webp')).toBe('image');
		expect(getFileTypeCategoryByExtension('drawing.svg')).toBe('image');
		expect(getFileTypeCategoryByExtension('scan.heic')).toBe('image');
		expect(getFileTypeCategoryByExtension('scan.heif')).toBe('image');
	});

	it('maps audio extensions to the AUDIO category', () => {
		expect(getFileTypeCategoryByExtension('song.mp3')).toBe('audio');
		expect(getFileTypeCategoryByExtension('sound.wav')).toBe('audio');
	});

	it('maps the pdf extension to the PDF category', () => {
		expect(getFileTypeCategoryByExtension('document.pdf')).toBe('pdf');
	});

	it('maps text extensions to the TEXT category', () => {
		expect(getFileTypeCategoryByExtension('notes.txt')).toBe('text');
		expect(getFileTypeCategoryByExtension('readme.md')).toBe('text');
		expect(getFileTypeCategoryByExtension('script.js')).toBe('text');
		expect(getFileTypeCategoryByExtension('app.ts')).toBe('text');
		expect(getFileTypeCategoryByExtension('component.tsx')).toBe('text');
		expect(getFileTypeCategoryByExtension('page.vue')).toBe('text');
		expect(getFileTypeCategoryByExtension('page.svelte')).toBe('text');
		expect(getFileTypeCategoryByExtension('data.json')).toBe('text');
		expect(getFileTypeCategoryByExtension('data.csv')).toBe('text');
		expect(getFileTypeCategoryByExtension('main.py')).toBe('text');
		expect(getFileTypeCategoryByExtension('main.rs')).toBe('text');
		expect(getFileTypeCategoryByExtension('run.sh')).toBe('text');
		expect(getFileTypeCategoryByExtension('paper.tex')).toBe('text');
		expect(getFileTypeCategoryByExtension('refs.bib')).toBe('text');
		expect(getFileTypeCategoryByExtension('kernel.cu')).toBe('text');
		expect(getFileTypeCategoryByExtension('kernel.cuh')).toBe('text');
		expect(getFileTypeCategoryByExtension('util.hpp')).toBe('text');
		expect(getFileTypeCategoryByExtension('note.hs')).toBe('text');
		expect(getFileTypeCategoryByExtension('app.properties')).toBe('text');
		expect(getFileTypeCategoryByExtension('server.log')).toBe('text');
	});

	it('is case insensitive and uses the last dot in the name', () => {
		expect(getFileTypeCategoryByExtension('PHOTO.JPG')).toBe('image');
		expect(getFileTypeCategoryByExtension('Archive.TAR.MD')).toBe('text');
		expect(getFileTypeCategoryByExtension('weird.name.PNG')).toBe('image');
	});

	it('returns null for unknown extensions, dotfiles and names without a dot', () => {
		expect(getFileTypeCategoryByExtension('archive.zip')).toBeNull();
		expect(getFileTypeCategoryByExtension('movie.mp4')).toBeNull();
		expect(getFileTypeCategoryByExtension('clip.webm')).toBeNull();
		expect(getFileTypeCategoryByExtension('')).toBeNull();
		expect(getFileTypeCategoryByExtension('noextension')).toBeNull();
		expect(getFileTypeCategoryByExtension('.gitignore')).toBeNull();
		expect(getFileTypeCategoryByExtension('file.exe')).toBeNull();
	});
});

describe('getFileTypeByExtension', () => {
	it('returns the category:fileType pair for image extensions', () => {
		expect(getFileTypeByExtension('photo.jpg')).toBe('image:jpeg');
		expect(getFileTypeByExtension('photo.jpeg')).toBe('image:jpeg');
		expect(getFileTypeByExtension('photo.png')).toBe('image:png');
		expect(getFileTypeByExtension('photo.gif')).toBe('image:gif');
		expect(getFileTypeByExtension('photo.webp')).toBe('image:webp');
		expect(getFileTypeByExtension('drawing.svg')).toBe('image:svg');
		expect(getFileTypeByExtension('scan.heic')).toBe('image:heic');
		expect(getFileTypeByExtension('scan.heif')).toBe('image:heic');
	});

	it('returns the category:fileType pair for audio extensions', () => {
		expect(getFileTypeByExtension('song.mp3')).toBe('audio:mp3');
		expect(getFileTypeByExtension('sound.wav')).toBe('audio:wav');
	});

	it('returns the category:fileType pair for video extensions', () => {
		expect(getFileTypeByExtension('clip.mp4')).toBe('video:mp4');
		expect(getFileTypeByExtension('clip.ogg')).toBe('video:ogg');
		expect(getFileTypeByExtension('clip.webm')).toBe('video:webm');
	});

	it('returns the category:fileType pair for pdf and text extensions', () => {
		expect(getFileTypeByExtension('document.pdf')).toBe('pdf:pdf');
		expect(getFileTypeByExtension('notes.txt')).toBe('text:plainText');
		expect(getFileTypeByExtension('readme.md')).toBe('text:md');
		expect(getFileTypeByExtension('main.cpp')).toBe('text:cpp');
		expect(getFileTypeByExtension('main.c')).toBe('text:cpp');
		expect(getFileTypeByExtension('main.h')).toBe('text:cpp');
		expect(getFileTypeByExtension('main.hpp')).toBe('text:cpp');
		expect(getFileTypeByExtension('page.html')).toBe('text:html');
		expect(getFileTypeByExtension('page.htm')).toBe('text:html');
		expect(getFileTypeByExtension('run.sh')).toBe('text:shell');
		expect(getFileTypeByExtension('run.bat')).toBe('text:shell');
		expect(getFileTypeByExtension('paper.tex')).toBe('text:latex');
		expect(getFileTypeByExtension('server.log')).toBe('text:log');
	});

	it('is case insensitive', () => {
		expect(getFileTypeByExtension('PHOTO.JPG')).toBe('image:jpeg');
		expect(getFileTypeByExtension('Document.PDF')).toBe('pdf:pdf');
	});

	it('returns null for unknown extensions and names without a dot', () => {
		expect(getFileTypeByExtension('archive.zip')).toBeNull();
		expect(getFileTypeByExtension('')).toBeNull();
		expect(getFileTypeByExtension('noextension')).toBeNull();
		expect(getFileTypeByExtension('.gitignore')).toBeNull();
		expect(getFileTypeByExtension('file.exe')).toBeNull();
	});
});

describe('isFileTypeSupported', () => {
	it('supports images, audio and pdf by extension', () => {
		expect(isFileTypeSupported('photo.png')).toBe(true);
		expect(isFileTypeSupported('song.mp3')).toBe(true);
		expect(isFileTypeSupported('document.pdf')).toBe(true);
	});

	it('falls back to true for text and unknown files (inclusive by default)', () => {
		expect(isFileTypeSupported('notes.txt')).toBe(true);
		expect(isFileTypeSupported('archive.zip')).toBe(true);
		expect(isFileTypeSupported('mystery.bin')).toBe(true);
		expect(isFileTypeSupported('')).toBe(true);
	});

	it('accepts an optional mime type argument without changing the result', () => {
		expect(isFileTypeSupported('photo.png', 'image/png')).toBe(true);
		expect(isFileTypeSupported('archive.zip', 'application/zip')).toBe(true);
		expect(isFileTypeSupported('notes.txt', 'text/plain')).toBe(true);
	});
});

describe('getFileTypeLabel', () => {
	it('returns EXCEL for application/vnd.ms-excel', () => {
		expect(getFileTypeLabel('application/vnd.ms-excel')).toBe('EXCEL');
	});

	it('returns WORD for application/vnd.ms-word', () => {
		expect(getFileTypeLabel('application/vnd.ms-word')).toBe('WORD');
	});

	it('returns SHEET for application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', () => {
		expect(getFileTypeLabel('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('SHEET');
	});
});
