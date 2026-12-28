# Launch

The site will live at **https://incursion-point.vercel.app**. The owner does not want it on their portfolio domain. The name Vercel first gave it, incursion-neon.vercel.app, shows the same thing.

Nothing is public until step 2. Until then both addresses show a blank page, and the real site is only on private test links.

## Steps

1. **Prepare the site.** Caching is set in `vercel.json`. Everything to launch is merged into `main`.
2. **Go live,** only on the owner's word. From an up-to-date `main`: `vercel deploy --prod`.
3. **Check it,** then add the link to the README.

## Checks after going live

- [ ] Opens without a login, in a private window
- [ ] The link shows the picture and the description when sent in iMessage and WhatsApp
- [ ] The home screen icon is the split planet on an iPhone
- [ ] Orbit, Between, Ground and each ending on an iPhone, and on a mid-range Android before sharing the link widely
- [ ] The info panel shows the credits and the unofficial fan work note
- [ ] A second visit does not download the images again

## If something goes wrong

`vercel rollback <deployment>` puts an earlier version back. `vercel ls incursion` lists them. The first one is the blank page, which takes the site offline without deleting anything.

## Worth knowing

- **Changing the address:** `vercel domains add <name>.vercel.app incursion`, then change `SITE_URL` in `vercel.json`, so shared links show the right picture.
- **Changing an image:** browsers keep the files in `public/assets` for 30 days, so give a changed image a new name and update `src/assets.ts`. Scripts, styles and typefaces get a new name by themselves.
- **Traffic:** Vercel's free plan includes 100 GB a month. A first visit is about 5.6 MB, so that is roughly 18,000 new visitors. Past that, Vercel can pause the whole account.
