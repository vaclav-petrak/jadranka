// Prepare the static photos for the web:  npm run photos
//  - site/photos/**/*.jpg        → at most 2000 px, compressed (in place)
//  - site/photos/small/**/*.jpg  → 800 px wide version for galleries and cards
// Photos that already have a small version are skipped, so nothing is compressed twice.
// Keep the originals elsewhere: the large file is overwritten.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../site/photos');
const todo = fs.readdirSync(ROOT, { recursive: true })
  .filter(f => /\.jpe?g$/i.test(f) && !f.startsWith(`small${path.sep}`) && !fs.existsSync(path.join(ROOT, 'small', f)));

sharp.concurrency(1);
let before = 0, after = 0, small = 0;
const total = todo.length;
await Promise.all([1, 2, 3, 4].map(async () => {
  for (let f; (f = todo.pop());) {
    const file = path.join(ROOT, f), out = path.join(ROOT, 'small', f);
    const src = fs.readFileSync(file);
    const big = await sharp(src).rotate().resize(2000, 2000, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
    const thumb = await sharp(src).rotate().resize({ width: 800, withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    if (big.length < src.length) fs.writeFileSync(file, big);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, thumb);   // last: marks the photo as done
    before += src.length; after += Math.min(big.length, src.length); small += thumb.length;
  }
}));
const mb = n => `${(n / 1e6).toFixed(1)} MB`;
console.log(`${total} photos: ${mb(before)} → ${mb(after)}, small versions ${mb(small)}`);
