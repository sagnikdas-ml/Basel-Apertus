# Helbling / Auri — Swiss-style OCR testing cards

Ten **fictional and deliberately invalid** training identity cards, styled after the supplied Swiss ID specimen. All are conspicuously marked **NO REAL ID**, **SPECIMEN**, and **NOT GOVERNMENT ISSUED**; there are no official security elements, machine-readable travel zones, or legitimate credentials. Faces are AI-generated from a synthetic art asset.

## Contents
- `images/`: exactly 10 full-resolution PNG cards; one unique fictional identity per file.
- `ground_truth.csv` and `.json`: exact expected OCR field values.
- `bookings.csv`: example fictional hotel records for downstream lookup tests.
- `contact_sheet.jpg`: thumbnail overview.

## OCR acceptance test
For each image, extract `surname`, `given_names`, `sex`, `nationality`, `date_of_birth`, `expiration_date`, and `document_number`. Normalize whitespace/case, then compare to `ground_truth.csv`. `ID_05` contains a diacritic (MÜLLER), and `ID_09` has an expired document; these are intentional edge cases.

These fixtures test **text recognition and field extraction**, NOT document authenticity, biometric identity, or forgery detection. Never use them for actual identification or room access.

## Suggested Git location
Copy or unzip the `recognition/test ID` directory into the repository on branch `recognition`. To share privately, simply send the ZIP to the UI/OCR developer; no public push is necessary.
