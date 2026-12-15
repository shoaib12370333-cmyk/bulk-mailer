# Bulk Mailer

Gmail ya apni private (domain wali) mail se login karo, template banao, list upload karo, aur ek click par sabko alag alag mail bhejo.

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

## Private mail (SMTP)

Sign-in page par **Use private mail** dabao aur ye likho: email, mail ka password, SMTP server aur port. Google ki verification is mein nahi lagti.

| Company | SMTP server | Port |
|---|---|---|
| Hostinger | `smtp.hostinger.com` | 465 |
| Namecheap Private Email | `mail.privateemail.com` | 465 |
| GoDaddy | `smtpout.secureserver.net` | 465 |
| Zoho | `smtp.zoho.com` | 465 |
| Brevo | `smtp-relay.brevo.com` | 2525 |
| cPanel | aam taur par `mail.aapkadomain.com` | 465 |

Ye aam settings hain. Sahi wali apni mail company se confirm karo.

- **Render free plan** ports 25, 465 aur 587 band rakhta hai. Wahan sirf port 2525 wali service chalegi, warna paid plan chahiye. Custom domain lagane se ye nahi badalta. Apne computer par `npm run dev` se chala kar test kar sakte ho.
- Password `APP_SECRET` se encrypt ho kar save hota hai. `APP_SECRET` badla to sabko dobara sign in karna hoga.
- Har company ki apni limit hoti hai. Limit aane par tool ruk kar baad mein dobara koshish karta hai. Zarurat ho to `DAILY_LIMIT` kam karo.
- Mail Spam mein na jaye, is ke liye domain par SPF, DKIM aur DMARC set karo.

## Custom domain (Render par)

1. Render → service → **Settings → Custom Domains** mein domain add karo, aur jo DNS record Render bataye wo domain company mein daalo.
2. Render → **Environment** mein `BASE_URL` = `https://aapkadomain.com` add karo. Ye na kiya to naye address par buttons kaam nahi karenge.
3. Google client mein `https://aapkadomain.com/auth/google/callback` bhi add karo.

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
