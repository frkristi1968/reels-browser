# Testplan · 0.1.9

## Utført i dette utviklingsmiljøet

- JavaScript-syntakskontroll med `node --check app/src/main/assets/reels_filter.js`: bestått.
- Atten deterministiske enhetstester med en simulert DOM: bestått.
- Manifest og Android-ressursenes XML: syntakskontroll ved pakking.
- GitHub Actions-konfigurasjon: inkludert. Versjon 0.1.0 besto 16 Chromium-tester, 10 simulerte DOM-tester, kompilering og lint. Versjon 0.1.1 la til tre nettlesertester for autentiseringsdialoger og ti JVM-tester av navigasjonsreglene. 0.1.2 legger til fem JVM-tester av Facebook OAuth, avgrensede landingssider og domenevalidering.

## Ikke utført

- Femtåtte Playwright-tester i ekte Chromium er inkludert, men kunne ikke kjøres i dette miljøet. Den installerte chromium-startfilen peker til et manglende nettleserprogram. GitHub Actions kjører disse før bygging.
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
2. Kontroller at den offisielle Instagram-innloggingen lastes. Test tofaktorautentisering, eventuelt alternativ metode via Instagram, og at godkjente challenge-/Meta-videresendinger fullføres i samme WebView. Godkjenn en forespørsel i den offisielle Instagram-appen hvis Instagram tilbyr det, gå tilbake uten omlasting, og bekreft at filteret er pauset mens sikkerhetssiden vises.
3. Se flere ordinære Reels; bekreft at video, lyd og scrolling fungerer.
4. Vent på en Reel merket Sponset/Sponsored. Den skal skjules, og appen skal forsøke å hoppe videre. Sjekk at telleren øker én gang.
5. Gjenta i vanlig feed; sjekk at øvrige innlegg og bildetekster bevares.
6. Slå filteret av og på; tidligere skjulte elementer skal gjenopprettes når filteret er av.
7. Slå menyfilteret av og på separat og kontroller at navigering/innlogging fortsatt er mulig.
8. Test fullskjerm, tilbakeknapp, rotasjon og avslutt fullskjerm.
9. Lukk appen, åpne igjen, og kontroller lokal statistikk og innlogging.
10. Nullstill statistikk, og test deretter slettefunksjonen for lokal login.
11. Kontroller at eksterne lenker krever bekreftelse og at appen håndterer nettfeil uten krasj.


## Ekstra manuell akseptansetest for Facebook

- Velg Fortsett med Facebook på innloggingssiden. Kontroller at Instagrams egen Facebook-knapp kan følges hvis den vises.
- Prøv Logg inn på Facebook først. Kontroller synlig offisielt domene, fullfør eventuell challenge og trykk Til Instagram. Bekreft at Meta kan tilby den koblede profilen hvis konto og Meta støtter det.
- Hvis Meta åpner et nytt vindu ved et trykk, kontroller at det har synlig domene, kan lukkes, at opprinnelig side beholdes og at filteret er pauset. Ukjente domener og sertifikatfeil skal avvises.
- Gå ut og inn av appen under autentisering. Kontroller at eksisterende innloggingsside fortsatt vises, at cookies beholdes og at ingen passord eller koder leses av appen.
- Kontroller at appen går tilbake til standard filter og strengere cookie-policy på Reels/feed, og at ingen Facebook-feed kan nås uten en pågående Facebook-innloggingsflyt.


## Akseptansetest for KI-filteret

- KI-filteret skal være av ved første oppstart. Aktiver med KI-knappen eller Meny, deaktiver og bekreft at innstillingen lagres.
- KI-merkede Reels skal hoppes over; merkede bildeinnlegg i feed skal skjules. KI-telleren skal øke, ikke annonsestatistikken med mindre kortet også er sponsormerket.
- Kontroller at et kort med begge merker forblir skjult hvis bare ett av filtrene slås av.
- Et innlegg som bare omtaler KI i bildetekst eller kommentar, skal ikke klassifiseres basert på dette.
- Under login/challenge må begge filtrene pauses. Verifiser Facebook-innlogging som beskrevet over.
- 0.1.4: Vis en Reel der «KI-innhold» står under kontonavnet, og kontroller at filteret hopper over den. Ved feil, åpne Meny → KI-diagnose og sjekk de lokale tallene.


## 0.1.5: Akseptansetest for reservehopp

- Med aktivt KI-filter, kontroller at en Reel merket KI-innhold under kontonavnet automatisk hoppes over også når ingen videokort kan identifiseres.
- Ved to eller flere etterfølgende merkede Reels, sjekk at de hoppes over, og at neste ordinære Reel ikke hoppes over. Ulastet innhold kan først sjekkes ved visning.
- Test manuell sveiping, settingsdialog, filter av og på, og sikkerhetssider. Reservehopp må ikke starte ved aktiv berøring, på feeden, på andre ruter eller under innlogging. Diagnose viser synlige uavklarte merker samt reserveforsøk, bekreftelser og forhåndssjekk.
- Native Android-sveip er kompilert, men fysisk telefon må fortsatt testes. Nettlesertestene simulerer at et godkjent sveip flytter visningen, og tester begrenset antall forsøk.


## 0.1.6: Respons etter automatisk KI-hopp

- La et KI-hopp fullføres. Sveip manuelt til flere ordinære Reels; de skal ikke skjules, pauses eller utløse et automatisert hopp.
- La flere påfølgende KI-Reels bli oppdaget; ett enkelt hopp skal fullføres før neste. Uvirksomt reservesveip gjentas ikke på samme Reel.
- Test at hver Reel stopper som ett helt kort, også når videokortet er lavere enn WebView på grunn av Instagram-navigasjonen. Test med mange forhåndslastede elementer og se på siste filterrunde i KI-diagnose. Reelle ytelsesegenskaper og native sveip må testes på telefon.

## 0.1.7: Forberedte KI-kort og visuell skjerming

- Se en ordinær Reel med flere etterfølgende KI-merkede kort. Forberedte kort skal skjermes uten geometriendring eller håndterte berøringer.
- La et frittstående KI-merke bli synlig. Midlertidig visuell skjerming skal fjernes ved hopp, resirkulering, avslag av filteret eller autentisering. Hvis hoppet ikke lykkes, skal skjermingen oppheves.
- Verifiser respons, faktisk videovisning, og fullskjerm på Android. Syntetiske nettlesertester bekrefter DOM-oppførsel, ikke levende Instagram-video eller enhetsytelse.

## 0.1.8: Rullerende buffer på seks kort (maks tolv ved behov)

- Se ordinære og flere etterfølgende KI-merkede Reels. Kontroller at første tilgjengelige kort uten synlig KI-merke nås, at posisjonen er nøyaktig, og at ingen ordinære kort hoppes over.
- Sjekk at buffer fylles etter hvert sveip, og at den ikke gjør layoutbelastende arbeid mens fingeren holdes nede. En KI-Reel uten et identifisert neste kort må aldri låse navigeringen.
- Undersøk KI-diagnose: antall tilgjengelige neste slots og KI-merker. Ingen videodata lagres lokalt i denne bufferen. Ingen svarte KI-deksler. Reell smoothness, merker og WebView-gester må testes på telefon.

## 0.1.9: Plassering av hele Reels i vanlig visning og fullskjerm

- Test manuell sveiping i begge visninger med begge filtre av og med KI-filter aktivt. Kontroller at en Reel står helt plassert og at brukeren fortsatt kan sveipe tilbake.
- Bytt til/fra fullskjerm og roter telefonen på en Reel lenger ute i listen; samme identifiserte kort skal beholdes. Prøv også automatisk KI-hopp og reservehopp.
- Ved delte kort, sjekk KI-diagnose for siste posisjonsavvik, antall rettinger og synlige kort. Testsiden bekrefter geometrien med statiske og responsive sythetiske kort, men ingen fysisk telefon er tilkoblet.
