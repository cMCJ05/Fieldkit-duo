# Field Kit Duo (home-screen web app for iPhone Duo)

This is Field Kit laid out for the folding iPhone Duo. It changes layout as you fold, unfold and turn the phone:

| How you hold it | Screen size (Safari) | Layout |
|---|---|---|
| Closed, upright | 382 × 580 | One column, tabs at the bottom, tighter header for the short screen |
| Closed, on its side or standing like a tent | 594 × 368 | Tabs move to a side rail, so the short screen keeps its height for results |
| Open like a book | 951 × 585 | Two panes, one each side of the fold, with a gap over the crease |
| Open, turned upright | 669 × 867 | Two panes |
| Open with Safari in Split View | 385 × 571 | One column |

The two panes:
- **Colour:** calculators on the left; the quiz, the Kelvin chart and the gel table on the right.
- **Light:** inverse-square and lux on the left; stops and a stops/light/distance chart on the right.
- **Log:** your setups on the left and the open setup on the right. Forms open over the left pane, so you can still see the setup while you edit it.

Folding or unfolding keeps whatever you were typing.

If you turn on **Settings → Apps → Safari → Advanced → Feature Flags → Viewport Segments API**, the gap lines up with the exact fold position that Safari reports. Without it, the gap sits at the centre of the screen.

It works on any other iPhone too, just as the plain iPhone version does.

## 1. Put it online (free, GitHub Pages)

1. Create a GitHub account at github.com if you don't have one.
2. Click **New repository**, name it `fieldkit-duo`, set it to **Public**, and create it.
3. Click **uploading an existing file**. Drag in **everything inside this folder**, including the `icons` folder, then click **Commit changes**.
4. Go to **Settings → Pages**. Choose **Deploy from a branch**, pick **main** and **/(root)**, and click **Save**.
5. After a minute or two, the site is at `https://YOUR-USERNAME.github.io/fieldkit-duo/`.

## 2. Install it

1. Open the link in **Safari**.
2. Tap **Share**, then **Add to Home Screen**, then **Add**.
3. Open it once from the home screen while you have signal. After that it works offline.

## Good to know

- **Data stays on each phone** and isn't synced. Deleting the home-screen icon deletes it, so export anything you need first.
- **Export for Blender** opens the share sheet. Choose Save to Files, AirDrop, Messages or Mail.
- **Updating:** upload the changed files to the same place, then close and reopen the app twice. If you add or rename files, also change `VERSION` at the top of `sw.js`.
- These same files also work as a Claude link. There, setups are saved to your Claude account instead.
