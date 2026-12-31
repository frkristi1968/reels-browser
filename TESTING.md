# Teststatus · 0.1.0

## Utført i dette utviklingsmiljøet

- JavaScript-syntakskontroll med `node --check app/src/main/assets/reels_filter.js`: bestått.
- Ti deterministiske enhetstester med en simulert DOM: bestått.
- Manifest og Android-ressursenes XML: syntakskontroll ved pakking.
- GitHub Actions-konfigurasjon: inkludert i kildekoden.

## Ikke utført

- Seksten Playwright-tester i ekte Chromium er inkludert, men kunne ikke kjøres i dette miljøet. Den installerte chromium-startfilen peker til et manglende nettleserprogram. GitHub Actions kjører disse før bygging.
- Kotlin/Android-kompilering og Android lint: ikke utført; Gradle og Android SDK manglet lokalt.
- APK-signering/installasjon, innlogging, persistering av cookies, live annonser, og fullskjerm på en Android-telefon: ikke testet.

## Kjør testene

```sh
node tests/filter.mock.test.cjs
cd tests
npm install
npx playwright install chromium
npm test
```

Playwright-tester bruker kun egen, syntetisk test-HTML. Alle forespørsler er avskåret; ingen Instagram-konto eller eksternt innhold benyttes.

## Manuell akseptansetest etter første bygg

1. Installer den signerte debug-APK-en på Android og åpne den.
2. Kontroller at https://www.instagram.com/reels/ lastes, og logg inn via Instagrams egen innlogging.
3. Se flere ordinære Reels; bekreft at video, lyd og scrolling fungerer.
4. Vent på en Reel merket Sponset/Sponsored. Den skal skjules, og appen skal forsøke å hoppe videre. Sjekk at telleren øker én gang.
5. Gjenta i vanlig feed; sjekk at øvrige innlegg og bildetekster bevares.
6. Slå filteret av og på; tidligere skjulte elementer skal gjenopprettes når filteret er av.
7. Slå menyfilteret av og på separat og kontroller at navigering/innlogging fortsatt er mulig.
8. Test fullskjerm, tilbakeknapp, rotasjon og avslutt fullskjerm.
9. Lukk appen, åpne igjen, og kontroller lokal statistikk og innlogging.
10. Nullstill statistikk, og test deretter slettefunksjonen for lokal login.
11. Kontroller at eksterne lenker krever bekreftelse og at appen håndterer nettfeil uten krasj.
