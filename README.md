# Reels Browser · Android-prototype 0.1.9

En uavhengig, norsk Android-nettleser for Instagram Reels. Den viser den offisielle mobilnettsiden i Android WebView, ikke en klone av Instagram-appen. Brukeren logger inn hos Instagram selv og beholder den personlige nettfeeden.

**Status:** uavhengig testprototype. APK produseres av GitHub Actions. Live Instagram-innlogging og challenge må fortsatt testes på en Android-telefon. Se TESTING.md.

## Funksjoner

| Funksjon | Implementasjon |
| --- | --- |
| Sponsede Reels | DOM-filter for eksplisitte annonsemarkører, inkludert «Sponset» og «Sponsored». Skjuler og pauser identifiserte videoer. |
| Automatisk hopp | Finner neste ikke-blokkerte videokort eller ruller til neste posisjon. Begrenset antall forsøk for å unngå ukontrollert scrolling. |
| Vanlig feed | Skjuler identifiserte sponsede innlegg med strukturelle avgrensninger mot bildetekster/kommentarer. |
| Skjul menyer | Skjuler gjenkjente navigasjonsmenyer på Reels/feed; egen bryter i innstillinger. |
| Fullskjerm | Skjuler appens topp- og bunnlinje samt systemlinjer; egen knapp for å avslutte. |
| Statistikk | Teller skjulte annonser og automatiske hopp forsøkt. Lagres lokalt; kan nullstilles. |
| KI-filter | Separat valg (av som standard) skjuler merkede KI-innlegg og KI-Reels, fører egen teller og forsøker å hoppe til neste Reel. |
| Filter av/på | Bryter i toppfelt og innstillinger; skjulte innlegg blir synlige ved deaktivering. |
| Innlogging | WebView lagrer Instagrams ordinære informasjonskapsler og DOM-lagring. Brukeren kan slette lokal nettøkt. |

## Bygg en APK i skyen (uten Android Studio)

Prosjektet inneholder `.github/workflows/build-android.yml`, en GitHub Actions-jobb:

1. Legg **innholdet i ReelsBrowser-mappen** i roten av en privat GitHub-repo, inkludert den skjulte `.github`-mappen.
2. Push til `main` eller `master`, eller start **Build Reels Browser APK** manuelt under Actions.
3. Workflow kjører syntetiske DOM-tester i Chromium, bygger Android med Gradle, utfører lint og verifiserer APK-signatur.
4. Last ned artefaktet `ReelsBrowser-0.1.9-debug`. ZIP-filen inneholder én standard-APK og SHA-256-kontrollsum.
5. Overfør selve .apk-filen til Android (f.eks. via Dropbox), åpne den og følg telefonens installasjonsdialog. Android kan kreve engangstillatelse til å installere apper fra den aktuelle filappen/nettleseren. Gi bare tillatelsen til en kjent, verifisert filkilde.

Debug-APK er signert for testinstallasjon, ikke en produksjonsutgave til Google Play. En ny CI-jobb kan få en ny debug-nøkkel. Android krever samme signatur ved oppdateringer; derfor kan en senere debug-utgave kreve avinstallasjon, som også sletter den lokale Instagram-økten. For en langsiktig versjon bør en varig, beskyttet signeringsnøkkel konfigureres.

## Android Studio / lokal bygging (for en utvikler)

- Android Studio med Android SDK Platform 35 og Build Tools 35.0.0
- JDK 17
- Gradle 8.9
- Android Gradle Plugin 8.7.3 og Kotlin 2.0.21 (lastes ned ved Gradle-synkronisering)

Åpne ReelsBrowser-mappen som et Gradle-prosjekt. Velg Gradle 8.9 som lokal distribusjon i IDE om nødvendig. Gradle-wrapper-binarien var ikke tilgjengelig i utviklingsmiljøet, så pakken inneholder bootstrap-skript i stedet. Hvis Gradle 8.9 er installert, kan en utvikler kjøre:

```sh
./bootstrap-gradle.sh
./gradlew assembleDebug
```

På Windows: `./bootstrap-gradle.ps1`, deretter `./gradlew.bat assembleDebug`.

Eller kjør direkte `gradle assembleDebug`. APK fra lokal bygging: `app/build/outputs/apk/debug/app-debug.apk`.

## KI-filter (oppdatert i 0.1.8)

Trykk **KI av** i toppraden for å slå på KI-filteret, eller bruk egen bryter under Meny. Innstillingen huskes lokalt. Den virker uavhengig av annonsefilteret på Reels og vanlig feed. Korte, eksakte KI-opplysninger (for eksempel «KI-innhold», «AI info», «Made with AI» og «Laget med KI») eller eksplisitt KI-metadata knyttet til et individuelt kort kan bli filtrert. Vanlige kommentarer/bildetekster om KI blir ikke forsøkt klassifisert. Filteret analyserer ikke bilder, lyd eller video, og kan derfor ikke sikkert fange umerket KI-innhold. KI-merking kan også omfatte innhold som er redigert med KI. Statistikk føres separat; et innlegg som er både annonse og KI-merket, kan telle i begge kategorier.

0.1.4 gjenkjenner også KI-innhold under kontonavnet, kompakte ki-merker etter medieelementet, og utvalgte merkestrukturer i mobilvisningen. **Meny → KI-diagnose** viser lokale tellere for kandidater, tilknyttede merker, uavklarte merker og skjulte kort. Ingen kontonavn eller annet nettinnhold sendes.

0.1.5 legger til en reservefunksjon for Reels der et synlig KI-merke ikke kan knyttes til ett videokort. Den prøver å rulle videre eller utføre et avgrenset sveip i appens egen WebView. Den forhåndssjekker også neste innlastede kort og kan hoppe over flere etterfølgende merkede kort når plasseringen er entydig. Ukjente eller ikke innlastede kort sjekkes ved visning. Hopp stopper etter tre uvirksomme forsøk for samme visning; vanlige brukerhandlinger, bakgrunn og sikkerhetssider har forrang. En reserveteller øker først når merket forsvinner eller visningen har flyttet seg etter et forsøk.

0.1.6 prioriterte respons ved manuell sveiping: KI-Reels hoppes over én om gangen uten å skjule videokortet eller pause en gjenbrukt avspiller. Neste merkede Reel forhåndssjekkes, men hvert enkelt hopp bekreftes før et nytt forsøk. Hopp bruker neste faktiske korts scroll-snap-posisjon, ikke skjermens høyde. Hvis den ikke kan fastslås, brukes et vanlig sveip. En uvirksom DOM-rulling kan følges av høyst ett native reservesveip for samme synlige merke. Filtrering bruker bufrede kandidater og utsetter belastende DOM-søk mens brukeren sveiper. Feedkort skjules fortsatt.

0.1.8 erstatter den visuelle KI-skjermingen med en rullerende buffer av seks allerede lastede, sammenhengende videokort etter det gjeldende kortet, med avgrenset utvidelse opptil tolv dersom alle seks er merket. Appen beholder kun elementreferanser og filterstatus, forkaster passerte oppføringer og fyller på når Instagram laster mer. En sammenhengende rekke av bekreftede KI-kort kan hoppes over i én øyeblikkelig, presist justert rulling til neste faktiske kort uten synlig KI-merke. Under visse oppadgående sveip kan et slikt forhåndskjent mål nås allerede ved slipp av fingeren; ellers kontrolleres etter at nettstedets naturlige rulling har roet seg. Ingen KI-visuelle deksler, skjulte videoelementer, endret snap-CSS, lastet ned video eller endret geometri. Hvis det ikke finnes et ubrutt kjent kortforløp, brukes den eksisterende konservative reservehåndteringen. Instagrams innlasting avgjør hvor mange kort og merker som er tilgjengelige; det er ikke mulig å garantere en klar umerket Reel i alle situasjoner eller at et sent lastet KI-merke ikke blinker frem.

0.1.9: En separat, lokal posisjonskontroll i vanlig visning og fullskjerm bruker den faktiske rulleflaten og flere synlige målepunkter. Når to sammenhengende, nesten fullhøye kort blir stående delvis synlige etter et sveip, justeres den mest synlige (eller kortet i sveiperetningen ved likhet) til riktig posisjon. Et allerede riktig plassert kort forblir urørt; det er ingen automatisk avspilling eller framdrift på ordinære Reels. En identifisert Reel beholdes ved viewport-endring. Etter automatiske hopp kontrolleres målets nøyaktige posisjon med høyst én reservejustering. Justeringen pauses ved berøring, autentisering og usikker geometri. Instagrams til enhver tid tilgjengelige DOM og WebView må fortsatt støtte målbare, rullbare videokort.

Fra 0.1.4 produseres kun standardversjonen. Tidligere side-ved-side-utgaver har eget app-ID og kan ikke oppdateres med standardfilen.

## Bruk

1. Ved første oppstart åpner appen Instagrams offisielle innloggingsside. Senere åpnes sist valgte innholdsfane.
2. Logg inn via **Instagrams offisielle skjema**, hvis Instagram ber om det. Bruk aldri en annen innloggingsside for Instagram-kontoen.
3. Trykk **Reels** eller **Feed** nederst. **Filter på** betyr at filteret er aktivert i appens innstillinger.
4. Trykk **Fullskjerm** for å skjule nettlesergrensesnittet. Avslutt med knappen på toppen eller tilbakeknappen.
5. Åpne **Meny** for å styre menyfilteret, nullstille statistikken, få innloggingshjelp eller slette lokal økt.

## Facebook-innlogging (nytt i 0.1.2)

- Trykk **Fortsett med Facebook** under innlogging eller i Meny. Velg **Bruk Instagrams Facebook-innlogging** og følg Metas offisielle sider hvis alternativet tilbys.
- Alternativt velger du **Logg inn på Facebook først**. Facebook åpnes i samme WebView, slik at dens egen nettleserøkt kan brukes ved retur til Instagram. Fullfør eventuelle sikkerhetskontroller og trykk **Til Instagram**.
- Brukerinitierte autentiseringsvinduer kan åpnes i et eget WebView-vindu med synlig domene, samme cookie-lager og avvisning av ukjente hovedsidenavigasjoner. Filteret kjører ikke i dette vinduet. Lukk vinduet når Meta har fullført eller avbrutt innloggingen.
- Den installerte Facebook-appens innlogging kopieres ikke. Meta kan kreve at du logger inn på nytt, godkjenner en challenge eller avvise WebView. Appen bruker ikke en egen OAuth-klient eller uoffisielle innloggings-API-er.

## Innlogging og challenge

- Bruk Instagrams egne alternativer for tofaktorautentisering, SMS, reservekode eller godkjenning, hvis Instagram tilbyr dem. Reels Browser lager eller sender aldri sikkerhetskoder selv.
- **Hjelp** i toppen på sikkerhetssiden åpner en veiledning. Via den kan du åpne den offisielle Instagram-appen, godkjenne din egen innloggingsforespørsel og gå tilbake til Reels Browser uten å laste på nytt.
- Den aktive WebView-økten beholdes når appen ligger i bakgrunnen. Ingen innloggingskoder eller passord leses eller lagres av Kotlin/JavaScript.
- Hvis den offisielle siden avviser en autentiseringskode, må du bruke en korrekt koblet Authenticator eller velge en alternativ metode Instagram selv tilbyr. Dersom Instagram avviser innlogging fra WebView, kan ikke appen garantere tilgang eller omgå dette.

## Arkitektur og personvern

- Native Kotlin-Activity med standard Android-komponenter og et eget mørkt nettlesergrensesnitt.
- Minste Android-versjon: Android 8.0 (API 26). Kompileres mot API 35, target API 34 for denne private prototypen.
- Bare INTERNET-tillatelse, ingen egen backend, ingen annonse-SDK, ingen analyse-SDK.
- Kotlin injiserer kun filteret på godkjente HTTPS-innholdsadresser under instagram.com. På dedikerte autentiseringssider injiseres det ikke. Ved synlige påloggingsfelt/2FA-dialoger på innholdssider settes filteret på pause; bare en boolsk indikator og filtertellere overføres til native kode, aldri feltverdier, passord, koder, cookies eller meldinger.
- SSL-feil avvises. Lokal filtilgang og klarteksttrafikk er deaktivert. Godkjente, eksakte Instagram- og Meta-domener kan brukes i innloggingsflyten. Facebook-sider er begrenset til autentiseringsruter og en kontekstavhengig landingsside etter Facebook-innlogging. Ukjente videresendinger blokkeres, og eksterne lenker åpnes bare etter brukerhandling og bekreftelse. Tredjeparts informasjonskapsler tillates midlertidig i autentiseringsflyten; de deaktiveres når man går tilbake til vanlig bruk. TLS-validering og sikker nettlesing beholdes.
- Nettleserinnlogging og teller lagres i appens lokale data. Instagrams sikkerhets- og sesjonsregler bestemmer hvor lenge innloggingen varer.
- Filteret bruker ingen uoffisielle API-er, og endrer ikke Instagram-kontoens serverdata. Det fjerner synligheten lokalt, ikke nødvendigvis annonsetrafikk.

## Kjente begrensninger

Instagram kan endre nettstedets DOM, språk, videospiller, annonsemerking eller WebView-innlogging. Prototypen må testes med reelle annonser på Android. Den vil ikke nødvendigvis fange alle annonser, og et innlegg med en liknende annonsemarkør kan i enkelte tilfeller bli skjult feilaktig. Annonser kan vises kort før filteret oppdager dem. Hvis ingen neste Reel er tilgjengelig i DOM-en, kan den skjulte Reelen etterlate et tomt felt; bla manuelt. Innlegg med innbakt kundesponsing uten formell annonsemerking kan ikke skilles sikkert fra vanlige innlegg. Statistikken kan telle samme annonse igjen etter en full omlasting.

Offisielle Meta-/Facebook-autentiseringsvideresendinger er nå tillatt. Andre identitetsleverandører og ikke-godkjente domener støttes ikke, og Meta kan fremdeles begrense innlogging i WebView. Vanlig Instagram-innlogging og eventuell 2FA må fungere i nettversjonen for at den skal kunne brukes. Funksjoner som kameraopplasting og push-varsler inngår ikke i denne prototypen.
