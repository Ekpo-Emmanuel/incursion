import { defineConfig } from 'vite';
import type { HtmlTagDescriptor } from 'vite';

declare const process: { env: Record<string, string | undefined> };

/** The site's own address. Vercel supplies it; SITE_URL overrides it, for any other host. */
const { SITE_URL, VERCEL_PROJECT_PRODUCTION_URL: host } = process.env;
const site = (SITE_URL ?? (host && `https://${host}`))?.replace(/\/+$/, '');

const og = (property: string, content: string): HtmlTagDescriptor => ({
  tag: 'meta',
  attrs: { property, content },
  injectTo: 'head',
});

export default defineConfig({
  plugins: [
    {
      // Apps that show link previews ignore an image without its full address, so it cannot be written in index.html.
      name: 'link-preview',
      transformIndexHtml: () =>
        site
          ? [
              og('og:url', `${site}/`),
              og('og:image', `${site}/preview.jpg`),
              og('og:image:type', 'image/jpeg'),
              og('og:image:width', '1200'),
              og('og:image:height', '630'),
              og(
                'og:image:alt',
                'Two Earths, one blue and one red, either side of a glowing seam, with the word Incursion split between them',
              ),
            ]
          : [],
    },
  ],
});
