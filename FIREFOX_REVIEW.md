# Firefox reviewer build

The source archive is generated from the release tag by the Firefox publishing workflow. It includes `package-lock.json` and all files needed to build the extension.

On Ubuntu with Node.js 24 and npm, run from the archive root:

```bash
npm ci
npm run build
```

The extension files are produced in `dist/`.
