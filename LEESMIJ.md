# TruckRoute – vrachtwagennavigatie voor je iPhone

## Online zetten (gratis, eenmalig, ±5 minuten op een computer)
De app moet op een https-adres staan, anders geeft de iPhone geen GPS door.

**Netlify Drop (makkelijkst)**
1. Pak `truck-nav.zip` uit.
2. Ga naar https://app.netlify.com/drop en sleep de map `truck-nav` erin.
3. Je krijgt een adres zoals `https://iets-moois-123.netlify.app`. Maak een gratis account aan zodat het adres blijft bestaan.

(GitHub Pages of Cloudflare Pages werken ook.)

## Op je iPhone zetten
1. Open het adres in **Safari**.
2. Tik op Delen (vierkantje met pijl) › **Zet op beginscherm**.
3. Open TruckRoute via het icoon en sta locatie toe.

## Gebruik
- Tik op het vrachtwagen-icoon en vul hoogte, breedte, lengte, gewicht en aslast in.
- Zoek een adres, of houd je vinger op de kaart om een punt te kiezen.
- **P-knop**: truckparkings, rustplaatsen en tankstations langs de route.
- **Start navigatie**: gesproken aanwijzingen in het Nederlands; nieuwe route als je afwijkt.
- Uitproberen aan je bureau: zet `?demo=4` achter het adres (gesimuleerd rijden, 4x sneller).

## Live verkeer (files)
Tik op het vrachtwagen-icoon › **Live verkeer** en plak een gratis TomTom-sleutel
(developer.tomtom.com › Dashboard › Keys). Dan krijg je files op de kaart, vertraging in je
aankomsttijd, snellere routes bij files, rijstrookadvies en maximumsnelheden.

## Routes kiezen en kosten
Na het zoeken zie je tot 3 routes met reistijd, afstand en geschatte kosten (diesel + tol).
Tik op een kaartje of op een grijze lijn om die route te kiezen. Verbruik, dieselprijs en
toltarieven per land stel je in bij het vrachtwagen-icoon › Kosten. De tol is een schatting
op basis van snelwegkilometers per land.

## Tussenstops en het onderpaneel
- Tik op **+ Tussenstop** onder de bestemming om tot 5 stops toe te voegen. Bij een truckparking
  of tankstation op de kaart kun je ook **Als tussenstop** kiezen.
- Sleep het streepje boven het onderpaneel naar beneden om het in te klappen, of tik erop.

## Favorieten, snelste volgorde en offline kaarten
- Tik op het sterretje naast de bestemming om een klant of adres als favoriet te bewaren.
  Tik op een leeg zoekveld om je favorieten en recente bestemmingen te zien.
- Met 2 of meer tussenstops verschijnt **Snelste volgorde**: de app zet de stops in de snelste volgorde.
- Instellingen › **Offline kaarten**: sla de kaart van je route of van een gebied op. Zonder internet
  zie je die kaart nog steeds. Een nieuwe route berekenen kan alleen met internet.

## Kaartopties, files en flitsers
- Rechtsonder staan nog twee knoppen: **Kaartopties** (satelliet, files, parkings, flitsers, spraak,
  alle instellingen) en **Mijn positie**.
- Files staan als oranje of rode lijn op de weg, met de vertraging erbij (bijv. +12 min). Tik erop voor details.
- Vaste flitsers komen uit OpenStreetMap. In Duitsland, Frankrijk en Zwitserland staan de meldingen
  automatisch uit, omdat ze daar verboden zijn.

## Voor het werk op de boerderij
- **Zoeken:** Nederlandse adressen via PDOK (overheid), Vlaamse via de adresdienst van Vlaanderen,
  Brussel/Wallonië/Duitsland via Photon en Nominatim (OpenStreetMap). Nederlandse adressen komen van de overheid. Ook "postcode + huisnummer"
  werkt, bijvoorbeeld "3888 MR 15". Bedrijfsnamen en buitenland via Photon.
- **Klantnotitie en precieze pin:** tik op het sterretje bij de bestemming. Geef een naam, een notitie
  ("silo achter de schuur") en tik op "Pin verplaatsen" om de pin op de inrit of silo te zetten.
  De notitie verschijnt (en wordt voorgelezen) zodra je binnen 2 km van de klant bent.
- **Geladen / leeg:** knop naast de bestemming of in Kaartopties. Leeg rekent de route met je
  leeggewicht (instellingen). Na aankomst vraagt de app of je gelost hebt.
- **Rijtijdenteller:** telt mee zolang de app open is, waarschuwt bij 4 uur en zoekt de dichtstbijzijnde
  truckparking op je route. "Pauze gehad" in Kaartopties zet de teller terug. De tachograaf blijft leidend.
- **Tussenstop overslaan:** tijdens het navigeren onderin bij "Naar stop 1 van 3".

## Tijdens het navigeren
- **Tandwiel** rechts: opties en alle instellingen. Pas je iets aan dat de route beïnvloedt (gewicht, hoogte,
  tol), dan rekent de app de route meteen opnieuw.
- **Rondkijken:** schuif of zoom met je vinger. Met "Terug naar navigatie" (of na 25 s vanzelf) volgt de kaart weer.
- **Route-overzicht** (knop met de lijn): de hele resterende route van boven, met alternatieven vanaf je
  huidige positie en het tijdsverschil. Tik er een aan om over die route verder te rijden.
- **+ en −**: hoe hoog je boven je vrachtwagen kijkt.

## Belangrijk
- Routes komen van de gratis Valhalla-server van OpenStreetMap (FOSSGIS). Die gegevens zijn niet altijd compleet: volg altijd de verkeersborden.
- Zet je de app op de achtergrond of gaat het scherm uit, dan stopt de navigatie. Houd de app open (het scherm blijft zelf aan tijdens het navigeren).
- De gratis diensten zijn bedoeld voor persoonlijk gebruik, niet voor een heel wagenpark.
