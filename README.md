# Bulk Mailer

Gmail se login karo, template banao, list upload karo, aur ek click par sabko alag alag mail bhejo.

## Apne computer par chalana

```powershell
npm install
```

```powershell
npm run dev
```

Phir browser mein `http://localhost:3000` kholo. Google connect hone tak tool **demo mode** mein chalta hai, yani koi asli mail nahi jati.

## Asli Gmail jodna (free, Testing mode)

1. [Google Cloud Console](https://console.cloud.google.com) mein naya project banao.
2. **APIs & Services → Library** mein **Gmail API** enable karo.
3. **Google Auth Platform** mein: app ka naam, support email, Audience **External**.
4. **Audience → Test users** mein apni Gmail add karo (aur jin dosto ko test karwana ho).
5. **Data Access → Add or remove scopes** mein `https://www.googleapis.com/auth/gmail.send` add karo.
6. **Clients → Create client → Web application**. "Authorized redirect URIs" mein ye likho:
   `http://localhost:3000/auth/google/callback`
7. Client ID aur Client Secret ko `.env` file mein daalo:

```powershell
Copy-Item .env.example .env
```

```powershell
notepad .env
```

8. Server band karke dobara `npm run dev` chalao. Ab "Sign in with Google" button aayega.

Login par "Google hasn't verified this app" likha aayega. Testing mode mein ye normal hai, **Continue** dabao.

**Client Secret kisi ko mat bhejo aur `.env` ko GitHub par mat daalo** (`.gitignore` mein pehle se hai).

## Limits

- Free Gmail: lagbhag 500 mail per din. Tool 450 par ruk jata hai aur baaki agle din khud bhejta hai (computer / server chalu hona chahiye).
- Testing mode: max 100 test users, aur login har 7 din mein expire hota hai. Aisa ho to dobara sign in karke **Continue** dabao.
- Ek baar mein max 2000 addresses.
- `localhost` par mail ka "Unsubscribe" link reply wali mail kholta hai. Aise logon ko "Sent campaigns" ke neeche **Block** kar do. Website online hone par asli unsubscribe link lagta hai.

## Baad mein: MongoDB, GitHub, Render

- **MongoDB Atlas:** free cluster banao, connection string (database naam `bulkmailer` ke saath) `MONGODB_URI` mein daalo. Na ho to data `data/db.json` mein rehta hai.
- **GitHub:** code push karo. `.env` aur `data/` push nahi honge.
- **Render:** Web Service, Build command `npm install && npm run build`, Start command `npm start`.
  Environment variables: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_SECRET` (lamba random text), `MONGODB_URI`, `BASE_URL` (aapka website address).
  Google client mein `https://<aapka-address>/auth/google/callback` bhi add karo.
- Render free plan so jata hai, to bhejna beech mein ruk sakta hai. Website kholne par aage se shuru ho jata hai.

## Tests

```powershell
npm test
```
