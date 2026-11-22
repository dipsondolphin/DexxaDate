# International display checks

The app has 26 language choices and 249 country and territory records. Arabic, Urdu and Persian use right-to-left document layout. Interface strings without a translation use English. Language, currency display country and time zone remain separate choices.

USD is the checkout currency. Local estimates use a dated provider rate when available. The rate service checks the currency, date and amount before use. If its cache and the provider are unavailable or invalid, checkout keeps its USD amount and the app leaves out the local estimate. Availability can vary by currency and day.

The international regression tests cover language fallback, direction, country mappings, USD quotes, invalid cache records and provider outages with a fictional rate source.
