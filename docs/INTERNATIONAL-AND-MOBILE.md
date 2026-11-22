# International and mobile pilot

## Languages

The interface offers 26 language choices: English, Yoruba (Nigeria), Hausa (West Africa), German, Russian, French, Spanish, Arabic, Chinese, Latin, Hindi, Korean, Japanese, Portuguese, Italian, Dutch, Turkish, Bengali, Urdu, Indonesian, Vietnamese, Thai, Swahili, Zulu, Afrikaans and Persian. No other Nigerian regional language is included in this catalogue.

Core navigation/account controls have bundled translations. Other copy falls back to its original English text. These are partial UI translations, not a claim of complete native-reviewed localisation. Member-written profiles and messages are preserved in their original language; AI translation remains inactive. New interface copy should use `T` or `useLocale().t`; missing keys never render empty. Translation dictionaries and locale metadata are version-controlled in `shared/`.

Arabic, Urdu and Persian switch the document to RTL, mirror navigation and preserve the layout of form controls. Language, country/territory, time zone and 12/24-hour preferences persist on the current device. Event times use the selected time zone; server quotas still reset at 00:00 UTC. Preferences are not yet synchronised across devices or stored in the account service.

## Country and currency display

The country selector contains 249 countries and territories. Currency mappings are derived from [Unicode CLDR currency data](https://github.com/unicode-org/cldr-json/blob/main/cldr-json/cldr-core/supplemental/currencyData.json) and include source/version/update metadata. Localised region names and currency formatting use `Intl`. Territories without an applicable tender currency use a clearly identified USD fallback in the mapping. Country selection controls display only; it does not claim physical presence, alter discovery location or establish payment availability.

USD is now the authoritative membership price and checkout-quote currency. Previous fixed NGN catalogue prices have been removed. A display country selects its local currency, and a reference rate provides an approximate local value. Quote amounts are calculated server-side in USD cents, ignoring submitted amounts or rates. The server persists the rate snapshot, display country and a 15-minute quote expiry alongside the USD amount.

The independent global service uses [Frankfurter v2](https://frankfurter.dev/) latest available daily reference rates. Provider date, source and cached/stale status are shown. Calls are bounded, coalesced and cached for one hour with durable local storage. A failed refresh may use a clearly labelled cached rate up to seven days old; older or unavailable rates produce no local estimate. Identity conversion for USD is always 1. Invalid, negative, mismatched and excessively old/future provider values are rejected.

Reference rates are not a promise of a bank's settlement rate. The UI explains that bank/provider fees and conversion rates can differ. Missing FX never prevents a USD quote or changes its amount. No payment provider is connected, and real checkout/settlement availability is not guaranteed in every listed jurisdiction.

Public endpoints: `GET /api/global/regions` and `GET /api/global/rates?currency=NGN`. The global service listens on 4106. Tests use a private local fixture provider; production requests use the fixed Frankfurter API endpoint. No user profile, email, IP-location lookup or precise location is sent by the application to obtain rates.

## Mobile first

Phone layouts have bottom navigation, single-column portrait cards, larger text, 44px minimum main action targets, 16px form inputs, safe-area padding and phone-sized profile dialogs. Tables scroll inside their containers instead of widening the page. Tablet and desktop grids remain responsive. Native selects and their options have explicit dark backgrounds and readable light text, including the Plan dropdown. Selected options use a contrasting blush background and dark foreground.

The web manifest and generated service worker provide an installable app shell on supported browsers and secure origins (including localhost for development). The worker caches only versioned static app assets. Account/API responses, conversations, personal profiles and current rates are never put into its cache. Offline state is visible; account operations still require the server. This is a PWA foundation, not an Android/iOS native application or an app-store release.

## Remaining work

Native-speaker review and broader copy coverage, translated legal/support content, account preference synchronisation, full assistive-technology testing, production exchange-rate monitoring, payment-provider integration, regional launch controls and full native delivery remain necessary. The Android pilot now exists; see ANDROID-APP.md for its implemented screens and outstanding acceptance criteria. Country/currency display coverage is separate from a country's supported payment or operational launch status.
