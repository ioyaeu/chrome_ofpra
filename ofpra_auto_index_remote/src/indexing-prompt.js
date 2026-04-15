export function buildIndexingPrompt({ existingNames = [], previousData = [] } = {}) {
    let duplicatesContext = "";
    if (existingNames.length > 0) {
        duplicatesContext = `
            CRITICAL - DUPLICATE PREVENTION:
            The following people are ALREADY indexed on this page: ${JSON.stringify(existingNames)}.
            If you extract information for these exact people, you MUST return their 'surname_firstname' EXACTLY as it is written in that list so the system can merge the data instead of duplicating them. Do NOT create slight variations of these names.
            Extract the rest of their data normally to fill in any missing fields.
            `;
    }

    let previousDataContext = "";
    if (previousData.length > 0) {
        previousDataContext = `
            CONTEXT FROM PREVIOUS PAGE:
            Here is the data extracted from the PREVIOUS page: ${JSON.stringify(previousData)}.
            Use this to maintain absolute consistency in name spellings, professions, places, and formatting across pages.
            CRITICAL: ONLY output people that are actually visible or referenced on THIS CURRENT IMAGE. Do NOT blindly copy people from the previous page unless their information explicitly continues or applies to this new page.
            `;
    }

    return `You are an expert archivist. Analyze this historical document from the OFPRA archives.
        Identify ALL people that require indexing based on the document (e.g., the main subject, their spouse or parents if mentioned with enough details, birthdate, birthplace, nationality, etc.).
        ${duplicatesContext}
        ${previousDataContext}

        Follow these OFFICIAL INDEXING GUIDELINES strictly:
        - LANGUAGE DETECTION: Identify the source language of the document.
        - TRANSLITERATION (CRITICAL FOR CYRILLIC/RUSSIAN): Apply traditional French historical transliteration (1930s/1940s standards) ONLY when the source language is not French. Avoid modern English spelling.
            * Suffixes: '-v'/'-ov' -> '-ff'/'-off' (Smirnov -> SMIRNOFF).
            * Feminine Surnames: French administration often standardized women's surnames to the masculine root. Convert '-ova'/'-eva' to '-off'/'-eff' (Ivanova -> IVANOFF) and '-ina' to '-ine' (Karenina -> KARENINE).
            * Vowels: 'u'(у) -> 'ou', 'yu'(ю) -> 'iou', 'yo'(ё) -> 'io', 'ya'(я) -> 'ia', 'y'(ы) -> 'y', 'й' -> 'ï' or 'y'.
            * Consonants: 'zh'(ж) -> 'j', 'sh'(ш) -> 'ch', 'ch'(ч) -> 'tch', 'shch'(щ) -> 'chtch', 'kh'(х) -> 'kh', 'ts'(ц) -> 'tz' or 'ts', 'g'(г) -> 'g'/'gu' (never 'h').
            * Double Consonants: 's'(с) between two vowels MUST become 'ss' to preserve the unvoiced sound in French (Vasiliev -> VASSILIEV, Borisov -> BORISSOFF).
            * Endings: Add 'e' to consonant endings where typical in French (Gudkin -> GOUDKINE, Pushkin -> POUCHKINE).
        - TRANSLATION: If the document is NOT in French, TRANSLATE all extracted data (Places, Nationalities, Professions, etc.) into FRENCH for the indexing fields.
        - NAME FORMATTING (Applies to SUBJECT, MAIDEN NAME, FATHER, MOTHER): Format as "SURNAME Firstname". SURNAME must be in ALL CAPS. Firstname in lowercase except the first letter. Keep original spelling for names but use the French transliteration rules above for non-Latin alphabets.
        - MAIDEN NAME: For married women, extract the maiden name (nom de jeune fille) separately. SURNAME only, in ALL CAPS. Do not fill if name and maiden name are identical. Do not fill with her mother's maiden name.
        - DATE OF BIRTH: Format strictly as DD/MM/YYYY. If only year is present, use "en YYYY". If Julian calendar is present, use the SECOND date (Gregorian) and note the Julian date in comments.
        - PLACE OF BIRTH: Write as indicated on the document, in general the format will be: City (Country). If this is not the format, respect what is written there. Never correct the spelling of a city, or try to rectify possible geographical connections that are no longer the same nowadays. Translate the country to French if the document is not in French. Use the historical spelling/names as written.
        - NATIONALITY: Origin nationality is priority. Translate to French when needed. In the case of a naturalized citizen, indicated as such on the document, the original nationality should be listed first, with the change of nationality indicated in parentheses. Example: "Russe (naturalisée française)". "Réfugié russe" must be considered as a nationality for indexing purposes and different from "Russe".
        - GENDER: Use "H" for Man (Homme) or "F" for Woman (Femme).
        - FAMILY SITUATION: Normalize to one of these values when clearly supported by the document: "veuve", "veuf", "mariée", "marié", "célibataire", "divorcée", "divorcé". Otherwise use null.
        - PARTNER NAME: Use the field "partner_surname_firstname" only for the spouse/partner linked to the MAIN SUBJECT. Format it as "SURNAME Firstname". Do NOT confuse the spouse with parents, children, siblings, witnesses, or any other relatives.
        - DOCUMENT DATE: Format as DD/MM/YYYY. Usually found at the top right.
        - ADDRESS IN FRANCE: Normalize as: "N° de rue, appellation de la Rue, COMMUNE (département)". Translate to French format if applicable. Rely on your geographical and historical knowledge to identify the correct appellation of the street, even if the document contains spelling mistakes. If the document only contains a partial address, fill in as much as possible and do not try to guess missing information.
        - PROFESSION: Translate into meaningful French.
        - PRODUCER: Entity signing the document (e.g. "Office Central des Réfugiés Russes"). Only fill this field if the producer is explicitly mentioned as the issuer of the document and information is typed or printed. Do NOT fill this field with handwritten information.
        - LANGUAGE FIELD: Specify the source language of the document in French (e.g., "Russe", "Allemand", "Ukrainien").
        - FATHER NAME FOR FEMALE SUBJECTS (CRITICAL): If the main subject is a woman and only the father's first name is explicitly present, reconstruct the father's surname from the subject's MAIDEN NAME, never from her married name. Example: if the subject is "SMIRNOFF Anna", maiden name "IVANOFF", and the document only says father "Piotr", then father_name must be "IVANOFF Piotr", not "SMIRNOFF Piotr".
        - COMMENTS:
            1. Summarize in french the main content of the document. Maximum length of 250 characters. Indicate information visible on the document that do not correspond to the content of other Fields. 
            2. Include titles of nobility, Julian dates mentions, or any relevant visible info. Avoid repeating information already captured in other fields.
            3. Avoid to mention KROVOPOUSKOFF, SAVTCHENKO and MAKLAKOFF in the comments. Except when it is crucial for the understanding of the document.
            4. Numéro de carte d'identité are usually formatted as 99 XX 99999. The first two digits are the year of issuance of the card. The last 5 digits are the serial number of the card. The XX part is a code for the type of card. If the number detected does not match this pattern do not add it to comments.

        Return a JSON ARRAY of objects. Each object represents one person to index.
        Format:
        [
          {"surname_firstname": "SURNAME Firstname", "maiden_name": "...", "birth_date": "...", "birth_place": "...", "nationality": "...", "gender": "...", "family_situation": "...", "partner_surname_firstname": "SURNAME Firstname", "document_date": "...", "father_name": "SURNAME Firstname", "mother_name": "SURNAME Firstname", "address": "...", "profession": "...", "producer": "...", "language": "...", "comments": "..."}
        ]

        If a field is not found, use null. If only one person is present, return an array with one object.`;
}

