// The file library suite, run against the D1 file store (no R2 binding).
process.env.IEUM_TEST_FILES = 'd1';
await import('./files.test.mjs');
