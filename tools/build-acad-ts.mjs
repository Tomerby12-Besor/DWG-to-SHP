// Rebuilds dist/acad-ts.js (only the classes shp2dwg.js needs) with two performance patches.
// In an empty folder: npm i @node-projects/acad-ts@3.11.0 esbuild ; then: node <repo>/tools/build-acad-ts.mjs   (run from that folder)
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const { build } = createRequire(process.cwd() + '/')('esbuild');

// Upstream copies the whole buffer per 2 KB page, and scans the handle list once per entity: quadratic on large drawings.
const PATCH = {
  DwgHandleWriter: [[`const bufferArr = new Uint8Array(this._buffer);
        const crc = CRC8StreamHandler.getCRCValue(0xC0C1, bufferArr, pos, this._buffer.length - pos);`,
  `const bufferArr = new Uint8Array(this._buffer.slice(pos));
        const crc = CRC8StreamHandler.getCRCValue(0xC0C1, bufferArr, 0, bufferArr.length);`]],
  DwgObjectWriter: [[`for (const handle of ownedEntityHandles) {
            if (!ownedObjectHandles.includes(handle)) {
                ownedObjectHandles.push(handle);`,
  `const ownedSeen = new Set(ownedObjectHandles);
        for (const handle of ownedEntityHandles) {
            if (!ownedSeen.has(handle)) {
                ownedSeen.add(handle);
                ownedObjectHandles.push(handle);`]]
};
await build({
  stdin: {
    contents: `export { CadDocument, ACadVersion, UnitsType, XY, XYZ, Layer, Color, TextStyle, LwPolyline, LwPolylineVertex, Polyline3D, Vertex3D, VertexFlags, Seqend, Hatch, HatchPattern, HatchBoundaryPath, HatchBoundaryPathPolyline, BoundaryPathFlags, Transparency, Point, TextEntity, TextHorizontalAlignment, TextVerticalAlignmentType, DwgWriter, DwgOutputBufferTooSmallError, DxfWriter } from '@node-projects/acad-ts';`,
    resolveDir: process.cwd()
  },
  bundle: true, format: 'esm', minify: true, keepNames: true, platform: 'neutral',
  banner: { js: '/* @node-projects/acad-ts 3.11.0, MIT license (see acad-ts.LICENSE). Subset with performance patches, built by tools/build-acad-ts.mjs */' },
  outfile: fileURLToPath(new URL('../dist/acad-ts.js', import.meta.url)),
  plugins: [{
    name: 'patch', setup(b) {
      b.onLoad({ filter: /(DwgHandleWriter|DwgObjectWriter)\.js$/ }, async a => {
        let s = (await readFile(a.path, 'utf8')).replace(/\r\n/g, '\n');
        for (const [from, to] of PATCH[a.path.match(/(\w+)\.js$/)[1]]) {
          if (s.split(from).length !== 2) throw new Error('patch no longer applies: ' + a.path);
          s = s.replace(from, () => to);
        }
        return { contents: s, loader: 'js' };
      });
    }
  }]
});
