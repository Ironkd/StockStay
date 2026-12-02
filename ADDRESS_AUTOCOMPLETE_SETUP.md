# Address autocomplete setup (step by step)

Address autocomplete uses Google's **Maps JavaScript API** and **Places API (New)**. Follow these steps to enable it.

> **Use "Places API (New)", not "Places API".** The older "Places API" (legacy) has been closed to new Google Cloud customers since 1 March 2025. A key from a newer project will be rejected by the legacy API. The app tries Places API (New) first and only falls back to the legacy widget (then to plain manual entry) if Google refuses the request, logging a warning to the browser console.

---

## Step 1: Open Google Cloud Console

1. Go to **https://console.cloud.google.com/**
2. Sign in with your Google account.

---

## Step 2: Create or select a project

1. At the top of the page, click the **project dropdown** (it may say "Select a project" or show a project name).
2. Click **"New Project"**.
3. Enter a name (e.g. **Stock Stay**).
4. Click **Create**.
5. Wait for the project to be created, then **select it** from the dropdown so it’s the active project.

---

## Step 3: Enable the required APIs

1. In the left sidebar, go to **"APIs & Services"** → **"Library"** (or open **https://console.cloud.google.com/apis/library**).
2. Search for **"Places API (New)"** (the entry marked *New*, not the plain "Places API").
3. Click **Places API (New)** → click **Enable**.
4. Go back to **Library** and search for **"Maps JavaScript API"**.
5. Click **Maps JavaScript API** → click **Enable**.
6. Billing must be enabled on the project (Google has a free monthly allowance).

---

## Step 4: Create an API key

1. In the left sidebar, go to **"APIs & Services"** → **"Credentials"** (or **https://console.cloud.google.com/apis/credentials**).
2. Click **"+ Create credentials"** at the top.
3. Choose **"API key"**.
4. Your key will be created. You can:
   - **Copy** the key now (you’ll add it in Step 5).
   - Click **"Restrict key"** and set:
     - **Application restrictions → Websites (HTTP referrers)**, adding **all** of: `http://localhost:5173/*`, the staging site (e.g. `https://stockstaging.vercel.app/*`) and the production site (`https://www.stockstay.ca/*`, plus any other production domain).
     - **API restrictions → Restrict key**, selecting **Maps JavaScript API** and **Places API (New)**. If this list omits Places API (New), Google answers `403 Permission denied` and autocomplete silently turns off.

---

## Step 5: Add the key to your app (local)

1. In your project **root** (same folder as `package.json`), open or create **`.env`** (or **`.env.local`**).
2. Add this line (replace with your actual key):

   ```
   VITE_GOOGLE_MAPS_API_KEY=your_api_key_here
   ```

3. Save the file.
4. **Restart your dev server** (stop `npm run dev` and run it again) so Vite picks up the new variable.

---

## Step 6: Test it

1. Run the app: `npm run dev`.
2. Go to **Sign up** (or **Settings** → Profile, or **Clients** → Add client).
3. You should see a **"Search address"** field above the address inputs.
4. Type part of an address (e.g. **123 Main** or a city name).
5. When suggestions appear, click one. Street, city, province, and postal code should fill in.

If the "Search address" field does **not** appear, the key is not set or not loaded. Check that:
- The variable name is exactly **VITE_GOOGLE_MAPS_API_KEY**.
- The file is in the **root** of the project (where `package.json` is).
- You restarted the dev server after adding it.

---

## Step 7: Production – set the key where the **frontend** is built

**Important:** `VITE_*` variables are used by the **React/Vite frontend** at **build time**. They are **not** read by the backend.

- If your **frontend** is on **Vercel** (or Netlify, etc.): add `VITE_GOOGLE_MAPS_API_KEY` in **Vercel** → your project → **Settings** → **Environment Variables**, ticking **Production**, **Preview**, **Development** and the custom **staging** environment (Preview does not apply to `staging`). Then **redeploy the frontend** (e.g. trigger a new deployment).
- If you only add the variable in **Railway**: it applies to the **backend** (Node server). The frontend bundle is built elsewhere (e.g. Vercel), so the key never gets into the app and "Search address" will not show.

**What to do:**

1. Open **Vercel** (or wherever stockstay.com / your app is hosted) → your **frontend** project.
2. Go to **Settings** → **Environment Variables**.
3. Add:
   - **Name:** `VITE_GOOGLE_MAPS_API_KEY`
   - **Value:** your Google Maps API key (e.g. the same one you use locally).
4. **Redeploy** the frontend (Deployments → … → Redeploy, or push a new commit) so the new variable is used in the build.

**Optional:** In Google Cloud Console → Credentials → your API key → **Application restrictions**, add your production domain(s) (e.g. `https://stockstay.com/*`) so the key only works on your site.

---

## Quick checklist

- [ ] Google Cloud project created/selected  
- [ ] **Places API (New)** enabled (not just the legacy "Places API")  
- [ ] **Maps JavaScript API** enabled  
- [ ] API key created and copied  
- [ ] `VITE_GOOGLE_MAPS_API_KEY=...` in root `.env` or `.env.local`  
- [ ] Dev server restarted  
- [ ] "Search address" appears and fills fields when you pick a suggestion  
- [ ] Key's HTTP referrers include localhost, staging and production; API restrictions include both APIs
- [ ] Same variable set in **every** Vercel environment: Production, Preview, Development **and the custom `staging` environment** (Preview does not cover it), then redeployed  

---

## If something goes wrong

- **"Search address" never appears**  
  Key not loaded. Confirm variable name, file location, and restart.

- **Suggestions don’t show (field behaves like a plain text box)**  
  Open the browser console (F12). The app logs why:
  - `[AddressAutocomplete] VITE_GOOGLE_MAPS_API_KEY is not set` – the variable is missing from the build (for deployed sites: add it to the right Vercel environment **and redeploy**).
  - `Google rejected the Maps API key (gm_authFailure)` – wrong or restricted key: check the referrer list and that Maps JavaScript API is enabled.
  - `Places API (New) request failed` / `403 Permission denied on the service` – **Places API (New)** is not enabled on the key's project, or the key's API restrictions exclude it.
  - `LegacyApiNotActivatedMapError` – the project only has the old Places API available; enable **Places API (New)** instead.

- **Billing:** Google Cloud has a free tier. For light use, address autocomplete often stays within it. You may need to enable billing on the project; check **Billing** in the Cloud Console.
