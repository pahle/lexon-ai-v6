// pdfjs-dist ships its types at types/src/pdf.d.ts but no declaration for
// the bundler-aware webpack.mjs entry — the entry re-exports the same API
// with the worker preconfigured.
declare module 'pdfjs-dist/webpack.mjs' {
  export * from 'pdfjs-dist';
}
