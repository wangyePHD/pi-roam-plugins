Mozilla PDF.js 5.7.284 (Apache-2.0, see LICENSE), from the official npm package pdfjs-dist, legacy/build.
Run prepare.mjs in an isolated copy with pdfjs-dist@5.7.284 installed to regenerate pdf.js. The adapter combines the library and its same-thread worker; it removes dynamic loading of external code and global PDF.js exports, and defers initialization until a PDF opens. Optional external image codecs and non-embedded CMaps are not supplied.
Kept local so the host does not need a package change or CDN access. No scripting sandbox loaded.

Original npm inputs, SHA-256
93a1c3b8106822070313c9a001623d086be33bc1f7743081eef27353f7266959  pdf.min.mjs
cd10f3bdfa9bb5eb7632776675385f5948f4b09afe6b8b563b6199aa99d5da52  pdf.worker.min.mjs
