# Deploy only the Documents website

Vercel hosts this site and its Postgres storage. TruthEngine stays on your laptop and fetches the hosted catalog and PDFs. Vercel never connects to your local server.

1. In Vercel, import the repository and set **Root Directory** to `documents-site`. Select **Other** for the framework.
2. Connect a Neon Postgres database to the Vercel project using a server-side `DATABASE_URL`. Deploy and open your Vercel URL. The site creates its document table on first use.
3. Upload the demo PDFs on the deployed site. The hosted catalog starts empty. PDFs previously uploaded to the local site are still in the local database and must be uploaded to the hosted site to appear there.
4. In the local TruthEngine `.env`, set `CURRICULUM_SITE_ORIGIN=https://your-documents-site.vercel.app` and restart TruthEngine. Keep `OLOSTEP_API_KEY` in the local backend environment for Olostep discovery. For the dashboard link, build with `VITE_DOCUMENTS_URL=https://your-documents-site.vercel.app npm run build --prefix frontend`.
5. In the Olostep console, scrape `https://your-documents-site.vercel.app/curriculum/catalog`. This public HTML page links directly to the PDFs. Use a deployment URL reachable without Vercel Deployment Protection.

The next local chat request checks hosted document versions and review decisions. When a new PDF needs indexing, TruthEngine uses Olostep to discover catalog links if the key is configured, then downloads and extracts the corresponding PDF locally. A verified or rejected version changes future answers. A rejected revision falls back to the last verified source when available.

The hosted demo uses passwordless upload and review. Anyone who can access it can change the demo catalog. Use only synthetic or public documents. PDFs can be at most 4 MiB.
