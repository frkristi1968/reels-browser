# Reels Browser · Android-prototype 0.1.0

En uavhengig, norsk Android-nettleser for Instagram Reels. Den viser den offisielle mobilnettsiden i Android WebView, ikke en klone av Instagram-appen. Brukeren logger inn hos Instagram selv og beholder den personlige nettfeeden.

**Status:** kildekodeprototype. APK er ikke inkludert i denne pakken. Android-bygging og testing på en telefon må gjennomføres. Se TESTING.md.

## Funksjoner

| Funksjon | Implementasjon |
| --- | --- |
| Sponsede Reels | DOM-filter for eksplisitte annonsemarkører, inkludert «Sponset» og «Sponsored». Skjuler og pauser identifiserte videoer. |
| Automatisk hopp | Finner neste ikke-blokkerte videokort eller ruller til neste posisjon. Begrenset antall forsøk for å unngå ukontrollert scrolling. |
| Vanlig feed | Skjuler identifiserte sponsede innlegg med strukturelle avgrensninger mot bildetekster/kommentarer. |
| Skjul menyer | Skjuler gjenkjente navigasjonsmenyer på Reels/feed; egen bryter i innstillinger. |
| Fullskjerm | Skjuler appens topp- og bunnlinje samt systemlinjer; egen knapp for å avslutte. |
| Statistikk | Teller skjulte annonser og automatiske hopp forsøkt. Lagres lokalt; kan nullstilles. |
| Filter av/på | Bryter i toppfelt og innstillinger; skjulte innlegg blir synlige ved deaktivering. |
| Innlogging | WebView lagrer Instagrams ordinære informasjonskapsler og DOM-lagring. Brukeren kan slette lokal nettøkt. |

## Bygg en APK i skyen (uten Android Studio)

Prosjektet inneholder `.github/workflows/build-android.yml`, en GitHub Actions-jobb for en privat repo:

1. Legg **innholdet i ReelsBrowser-mappen** i roten av en privat GitHub-repo, inkludert den skjulte `.github`-mappen.
2. Push til `main` eller `master`, eller start **Build Reels Browser APK** manuelt under Actions.
3. Workflow kjører syntetiske DOM-tester i Chromium, bygger Android med Gradle, utfører lint og verifiserer APK-signatur.
4. Last ned artefaktet `ReelsBrowser-0.1.0-debug`. Inne i ZIP-filen ligger `ReelsBrowser-0.1.0-debug.apk` og SHA-256-kontrollsum.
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

## Bruk

1. Start appen. Den åpner Instagram Reels (eller den sist valgte fanen).
2. Logg inn via **Instagrams offisielle skjema**, hvis Instagram ber om det. Bruk aldri en annen innloggingsside for Instagram-kontoen.
3. Trykk **Reels** eller **Feed** nederst. **Filter på** betyr at filteret er aktivert i appens innstillinger.
4. Trykk **Fullskjerm** for å skjule nettlesergrensesnittet. Avslutt med knappen på toppen eller tilbakeknappen.
5. Åpne **Meny** for å styre menyfilteret, nullstille statistikken eller slette lokal økt.

## Arkitektur og personvern

- Native Kotlin-Activity med standard Android-komponenter og et eget mørkt nettlesergrensesnitt.
- Minste Android-versjon: Android 8.0 (API 26). Kompileres mot API 35, target API 34 for denne private prototypen.
- Bare INTERNET-tillatelse, ingen egen backend, ingen annonse-SDK, ingen analyse-SDK.
- Kotlin injiserer en lokal JavaScript-fil bare på godkjente HTTPS-adresser under instagram.com. Ingen JavaScript-til-native-bro. Bare tellerverdier leses fra filteret, ikke passord, cookies, meldinger eller skjemafelt.
- SSL-feil avvises. Lokal filtilgang og klarteksttrafikk er deaktivert. Eksterne HTTPS-lenker krever godkjenning og åpnes utenfor appen. Instagram kan selv sende forespørsler og lagre kontoøkten på vanlig måte.
- Nettleserinnlogging og teller lagres i appens lokale data. Instagrams sikkerhets- og sesjonsregler bestemmer hvor lenge innloggingen varer.
- Filteret bruker ingen uoffisielle API-er, og endrer ikke Instagram-kontoens serverdata. Det fjerner synligheten lokalt, ikke nødvendigvis annonsetrafikk.

## Kjente begrensninger

Instagram kan endre nettstedets DOM, språk, videospiller, annonsemerking eller WebView-innlogging. Prototypen må testes med reelle annonser på Android. Den vil ikke nødvendigvis fange alle annonser, og et innlegg med en liknende annonsemarkør kan i enkelte tilfeller bli skjult feilaktig. Annonser kan vises kort før filteret oppdager dem. Hvis ingen neste Reel er tilgjengelig i DOM-en, kan den skjulte Reelen etterlate et tomt felt; bla manuelt. Innlegg med innbakt kundesponsing uten formell annonsemerking kan ikke skilles sikkert fra vanlige innlegg. Statistikken kan telle samme annonse igjen etter en full omlasting.

Eksterne innloggingsflyter (for eksempel via Facebook) kan bli begrenset av at appen bare tillater Instagram som hovedside. Vanlig Instagram-innlogging og eventuell 2FA må fungere i nettversjonen for at den skal kunne brukes. Funksjoner som kameraopplasting og push-varsler inngår ikke i denne prototypen.
