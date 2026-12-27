export const GlobalWorkerOptions: { workerSrc: string };
export type Page = {
	getViewport(opts: { scale: number }): { width: number; height: number };
	render(opts: {
		canvas: HTMLCanvasElement;
		viewport: { width: number; height: number };
		transform: number[];
		annotationMode: number;
	}): { promise: Promise<void>; cancel: () => void };
	cleanup(): boolean;
};
export type Document = { numPages: number; getPage(n: number): Promise<Page> };
export function getDocument(opts: {
	data: Uint8Array;
	useWasm: boolean;
	isEvalSupported: boolean;
	maxImageSize: number;
	useSystemFonts: boolean;
	enableXfa: boolean;
}): { promise: Promise<Document>; destroy: () => Promise<void> };

export function engine(): { getDocument: typeof getDocument; GlobalWorkerOptions: typeof GlobalWorkerOptions };
