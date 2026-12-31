# Bangla voice test

A static page for trying tinyasr's Bangla models with a microphone or an audio file. Recognition runs in the browser
(WebAssembly); no audio is uploaded.

```bash
node bangla/build.mjs                       # -> bangla/dist (about 80 MB)
cd bangla/dist && npx vercel deploy --prod  # needs a Vercel login
```

Deploy `dist` rather than importing the repository: the repository holds every language's model (1.3 GB).
`vercel.json` sends the COOP / COEP headers that WebAssembly threads need. The microphone needs HTTPS or localhost.
