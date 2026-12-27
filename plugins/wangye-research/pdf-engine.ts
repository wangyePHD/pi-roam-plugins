import { engine } from "./vendor/pdfjs/pdf.js";
export function openPDF(data: Uint8Array) {
	const { getDocument } = engine();
	return getDocument({
		data,
		useWasm: false,
		isEvalSupported: false,
		maxImageSize: 32_000_000,
		useSystemFonts: true,
		enableXfa: false,
	});
}
