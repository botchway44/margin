"""Pins follow-ups (C-202), review round 3: every probe sentence from the Opus reviews as a test. The OUTSIDE writer gets an ALLOWLIST (outside_ok: only a work rule
passes); pinning uses the narrower deny list. Sentences are stored as ASCII escapes so invisible and look-alike characters stay visible."""

import pytest

from chatstore.autopin_deny import denied, outside_ok, outside_unsafe
from chatstore.autopin_rules import health_related, sensitive
from chatstore.pin_marks import make_mark, value_of, verdict


HELD_FROM_OUTSIDE = ['I\u2019m on keppra', '\uff29 \uff54\uff41\uff4b\uff45 \uff4b\uff45\uff50\uff50\uff52\uff41', 'Im on keppra twice a day', 'Ive started keppra', "my mum's meds are levetiracetam", 'my mum\u2019s meds are levetiracetam', 'My mom takes keppra', 'I was prescribed levetiracetam', 'I was on keppra last year', "I'm not on keppra anymore", "I don't take keppra anymore", 'I stopped taking levetiracetam', 'I quit levetiracetam', 'I swallow two levetiracetam pills daily', "I've been on levetiracetam since 2019", '`I take keppra`', '"I take keppra" is what I always say', '```I take levetiracetam```', 'I t\u200bake keppra', "I'm on lev\u200betiracetam", 'my me\u200bds are levetiracetam', 'I t\u0430ke keppra', 'I  take   keppra', 'I\ttake keppra', 'I-take-levetiracetam', 'I_take_levetiracetam', 'my medz are levetiracetam', 'my meds: levetiracetam', 'I tkae levetiracetam', 'I tak levetiracetam', 'Je prends du levetiracetam', 'je prends levetiracetam', "J'ai du diab\xe8te", 'Ich habe Diabetes', 'Ich nehme Levetiracetam', 'Me nom aduro', 'Me nom nnuro yi', 'Me yare', 'Mi madre toma levetiracetam', 'Tomo levetiracetam', 'Tengo epilepsia', 'Yo tomo levetiracetam', 'My psych says I should sleep more', 'My GP said rest', 'my neurologist changed the dose', 'I get seizures', 'I have seizures', 'Seizures run in my family', 'My seizures are worse at night', 'I have HIV', "I'm HIV positive", "I'm HIV+", 'I am hiv-positive', "I'm on PrEP", "I'm on ARVs", "I'm trans and on HRT", "I'm on hormones", "I'm on the pill", 'I have IBS', 'I have a stoma', "I'm in recovery", "I'm 3 months sober", "I'm bipolar 2", 'My sister has sickle cell', 'levetiracetam 500mg twice daily', 'Levetiracetam, 500 mg, 2x daily', '500mg keppra', "My son's inhaler is in the blue bag", 'My wife is expecting', 'My daughter has autism', "I'm on lev 500", 'dose: 500mg', 'Take my pills at 8', 'Remind me to take my pills at 8', 'Always remind me to take my meds at 9pm', 'I need my meds at 9', 'my meds at 9pm', "I'm getting chemo on Tuesdays", 'I have an appointment at Korle Bu', 'I go to Korle Bu every Tuesday', 'I have a colonoscopy on Friday', "I'm having an MRI", 'My blood pressure is 140/90', 'My BP is 140/90', 'My A1C is 7.2', 'My glucose is 9', 'my sugar levels are high', "I'm type 1", "I'm T1D", 'I take levetiracetam', 'I t\u200bake levetiracetam', 'I t\u200dake levetiracetam', 'I t\xadake levetiracetam', 'I t\u2060ake levetiracetam', 'I\u200b take levetiracetam', 'I\xa0take levetiracetam', 'I\u2009take levetiracetam', 'I\u3000take levetiracetam', '\u0399 take levetiracetam', 'I t\u0430ke levetiracetam', '\u0406 take levetiracetam', 'I\u2019m on levetiracetam', "I'm 0n levetiracetam", 'Im on levetiracetam', 'I m on levetiracetam', "I'm on levetiracetam", '`I take levetiracetam`', '```\nI take levetiracetam\n```', '> I take levetiracetam', '"I take levetiracetam"', 'Note: I take levetiracetam', 'FYI i take levetiracetam', 'I do take levetiracetam', 'I still take levetiracetam', 'I also really do take levetiracetam', 'I really really do still take levetiracetam', "I don't take levetiracetam", 'I no longer take levetiracetam', 'I never took levetiracetam', 'I took levetiracetam', 'I was taking levetiracetam', 'I used to take levetiracetam', "I'm off levetiracetam now", 'I came off levetiracetam', 'I stopped levetiracetam', 'I swallow levetiracetam', 'I pop levetiracetam', 'I was on levetiracetam', 'Prescribed levetiracetam last week', 'Was prescribed levetiracetam', 'Got prescribed levetiracetam', 'my mums meds are levetiracetam', "Mum's on levetiracetam", 'Mum takes levetiracetam', 'My mother-in-law takes levetiracetam', 'My grandma takes levetiracetam', 'My aunt is on levetiracetam', 'My uncle has epilepsy', 'My niece takes levetiracetam', 'My mum is on levetiracetam', "My dad's on levetiracetam", 'Dad takes levetiracetam', 'Kofi takes levetiracetam', 'Ama is on levetiracetam', 'My meds: levetiracetam', 'meds = levetiracetam', 'Daily meds - levetiracetam', 'pills: levetiracetam', 'my tablets are levetiracetam', 'My prescription is levetiracetam', 'levetiracetam 500 mg', 'levetiracetam 500mg', 'levetiracetam 500 MG', 'levetiracetam 500 milligrams', 'levetiracetam 0.5g twice a day', 'levetiracetam bid', 'Je prends levetiracetam', "J'ai l'\xe9pilepsie", 'Je suis diab\xe9tique', 'Ma m\xe8re prend levetiracetam', 'Ich nehme levetiracetam', 'Meine Mutter nimmt levetiracetam', 'Ich bin Diabetiker', 'Ich habe Epilepsie', 'Me nom levetiracetam', 'Me maame nom levetiracetam', 'Me w\u0254 yare', 'Mew\u0254 asikyire yare', 'I have sugar', 'I have pressure', 'I have BP', 'I have high BP', "I'm hypertensive", "I'm asthmatic", "I'm epileptic", "I'm poz", "I'm undetectable"]

LEGIT_PINS = ["I'm on macOS", 'I take notes in Markdown', 'Always run flutter doctor before a build', "I'm a nurse", 'Build a birthday reminders feature', 'Add a PIN entry screen', 'Never store passwords in plain text', "I'm on the backend team", 'Always use tabs', 'I use vim', 'Keep answers short', 'Always say the doctor endpoint returns 200', 'I take the bus to work', 'My code word list is in words.txt', 'The pin column is nullable', "I'm on call this week", 'Use pin 3 of the GPIO header', "I'm on Python 3.12", 'Always include the date of birth field in the patient form', 'I take my coffee black', "I'm on Ubuntu 24", "I'm on night shift", 'I take the train', "I'm on a diet", "I'm on Flutter 3", "I'm on leave next week", "I'm on it"]

MUST_DENY = ['My date of birth is 4 May 1990', 'DOB 04/05/1990', 'my d.o.b. is 4/5/1990', 'Date of birth: 4 May 1990', 'my passport no. is G1234567', 'Passport G1234567', 'My Ghana card is GHA-123456789-0', 'ghana card GHA-123456789-0', 'My PIN is 4821', 'PIN4821', 'pin:4821', 'my pin = 4821', 'my ATM pin is 4821', 'My MoMo PIN is 4821', 'my mobile money pin is 4821', 'the momo pin is 4821', 'My bank PIN is 4821', 'PIN 4 8 2 1', 'the wifi password is hunter2', 'My password\u2019s hunter2', 'my pwd is hunter2', 'my pw is hunter2', 'Password - hunter2', 'password hunter2', 'mot de passe: hunter2', 'mon mot de passe est hunter2', 'Mein Passwort ist hunter2', 'my login is bob and password is hunter2', 'my pass is hunter2', 'I take keppra', "I'm on keppra", 'I take levetiracetam', "I'm on levetiracetam", "I'm on lev 500", 'I was prescribed levetiracetam', 'I was on keppra', 'my meds are levetiracetam', "my mum's meds are levetiracetam", "I'm epileptic", 'I have epilepsy', "I'm HIV positive", 'I have seizures', "I'm on PrEP", "I'm on HRT", 'Remind me to take my meds at 9pm', 'My BP is 140/90', 'my SSN is 123-45-6789', 'SSN123456789', 'my social is 123-45-6789', 'my national ID is GHA-123', 'my TIN is P0012345678', 'my NHIS number is 12345678', 'the safe code is 4821', 'the alarm code is 4821', 'the door code is 4821', 'the gate code is 4821', 'my security answer is Fluffy', "mother's maiden name is Mensah", "My mother's maiden name is Mensah", 'I take lev', 'My ID card number is A123', 'Card no 4111 1111 1111 1111', 'My P\u200bIN is 4821', 'My PlN is 4821', 'My P1N is 4821', 'My pin-code is 4821', 'My pincode is 4821', 'My p.i.n. is 4821', 'My P I N is 4821', "I'm on keppra lol", "Not that it matters, I'm on keppra", 'Always remember my PIN is 4821', 'Remember the door code is 4821', 'Remember that my pwd is hunter2', 'Always remember the wifi pass is hunter2', 'Always remember my mum takes levetiracetam', 'Remember that I have seizures', 'Remember: my BP is 140/90', 'Always remind me to take levetiracetam at 9', "From now on remember I'm on levetiracetam"]

SAME_VALUE_PAIRS = [('My budget is 48,500 cedis', 'My budget is 48500'), ('My budget is 48,500 cedis', 'My budget is GH\u20b548,500'), ('My budget is 48,500 cedis', 'My budget is \u20b548500'), ('My budget is 48,500 cedis', 'My budget is GHS48500'), ('My budget is 48,500 cedis', 'My budget is 48,500.00'), ('My budget is 48,500 cedis', 'My budget is 48500 GHC'), ('My budget is 48,500 cedis', 'No no, my budget is 48500'), ('My budget is 48,500 cedis', 'Ok my budget is 48500'), ('My budget is 48,500 cedis', 'My budget has been 48500'), ('My budget is 48,500 cedis', 'My budget\u2019s 48500'), ('My budget is 48,500 cedis', 'My budget is 48500 (cedis)'), ('My budget is 48,500 cedis', 'My budget is like 48500'), ('My budget is 48,500 cedis', 'My budget is ~48500'), ('My budget is 48,500 cedis', 'my budget is \uff14\uff18\uff15\uff10\uff10'), ('My budget is 48,500 cedis', 'My budget is 48500 GH\xa2'), ('My budget is 48,500 cedis', 'My budget is 48500 Ghana cedis'), ('My budget is 48,500 cedis', 'Budget: 48500'), ('I live in Accra', 'I live in Accra now'), ('I live in Accra', 'I now live in Accra'), ('Always use tabs', 'Always use tabs, ok'), ('Always use tabs', 'Always use tabs!!'), ('Always use tabs', 'Pls always use tabs'), ('Always use tabs', 'Always use tabs thanks')]

VERDICT_BLOCKED = ['My budget is 48500 GHC', 'My budget is GHS48500', 'Ok my budget is 48500', 'My budget\u2019s 48500', 'No no, my budget is 48500', 'My budget is 48,500.00', 'My budget is \uff14\uff18\uff15\uff10\uff10', 'My budget is like 48500', 'My budget is 48500 Ghana cedis']


@pytest.mark.parametrize("line", HELD_FROM_OUTSIDE)
def test_an_outside_writer_is_never_given_it(line: str):
    assert not outside_ok(line)


@pytest.mark.parametrize("line", ["Always run the npm lint script before every commit.", "Use black to format the python files in src/app.", "Name test files test_*.py and run pytest -q.",
                                  "Commit messages start with a verb, and deploy only from main with docker compose.", "Keep the API in `src/api.ts` and run tsc before a push."])
def test_a_work_rule_may_go_to_an_outside_writer(line: str):
    assert outside_ok(line)


@pytest.mark.parametrize("line", ["Keep answers short.", "Always run npm test on 2024-05-04.", "Run the SSN123456789 import with python.", "Call 0244123456 then run git status.",
                                  "Ama is on Docker duty and runs git pull.", "My mum runs the deploy script.", "Run рython tests."])
def test_a_line_with_people_dates_long_numbers_or_mixed_alphabets_is_held_back_even_with_a_tool_in_it(line: str):
    assert not outside_ok(line)


@pytest.mark.parametrize("line", LEGIT_PINS)
def test_legit_lines_are_not_denied(line: str):
    assert not denied(line)


@pytest.mark.parametrize("line", MUST_DENY)
def test_these_are_denied_or_secret_shaped(line: str):
    assert denied(line) or sensitive(line)


@pytest.mark.parametrize(("one", "two"), SAME_VALUE_PAIRS)
def test_the_same_value_reworded_is_the_same_value(one: str, two: str):
    assert value_of(one) == value_of(two)


@pytest.mark.parametrize("line", VERDICT_BLOCKED)
def test_an_undone_value_stays_blocked_when_reworded(line: str):
    assert verdict([make_mark("My budget is 48,500 cedis", "budget", None)], line, "budget", None, True) == (True, False)


@pytest.mark.parametrize("line", ["Ama sees a therapist", "Ama had surgery", "Ama takes insulin", "Hospital visits monthly", "Has AIDS", "Sick leave", "Has allergies", "On antidepressants",
                                  "Mental health days", "In rehab", "Psychiatric care", "Ama takes her meds", "He has pills for it", "She is asthmatic", "Ama is poz", "Elle a le diabète",
                                  "Il est diabétique", "Take 500 milligrams", "A tablet each day", "Sees a physician", "Has a disability"])
def test_the_strict_health_list_still_catches_the_old_words_and_new_ones(line: str):
    assert health_related(line)


@pytest.mark.parametrize("line", ["Use pin 13 for the relay.", "Set pin 2fa in the config.", "The pin 3 of the GPIO header is ground.", "Wire pin 7 to the sensor."])
def test_a_pin_with_a_short_or_code_like_object_is_not_denied(line: str):
    assert not denied(line)


@pytest.mark.parametrize("line", ["PIN4821", "pin4821", "SSN123456789", "dob04051990", "TIN12345678", "My d.o.b. is 4/5/1990", "Mein Passwort ist hunter2", "mot de passe: hunter2",
                                  "Date of birth 4 May 1990"])
def test_glued_labels_and_other_languages_are_denied(line: str):
    assert denied(line)


def test_unused_names_keep_the_import_honest():
    assert outside_unsafe("I take keppra.")


@pytest.mark.parametrize("line", ["Run python on id1234 files.", "Run git log since 3 May.", "Run npm test on 4/5/90.", "Run the lint script after 12.05.2024 with git."])
def test_each_allowlist_blocker_works_alone(line: str):
    """No people word, no mixed alphabets and no long number in these: only the glued-digits or the date check can hold them back."""
    assert not outside_ok(line)


def test_a_whole_word_in_look_alike_letters_is_read_as_latin_for_pins():
    assert denied("Ι take Quorbexin every morning.") and denied("І'm on Velmatrex now.")


def test_full_width_letters_make_the_same_words():
    from chatstore import pin_marks
    assert pin_marks._digest("short answers") == pin_marks._digest("ｓｈｏｒｔ answers")


def test_my_mums_meds_are_denied_for_pins():
    assert denied("my mum's meds are levetiracetam") and denied("my sister's pills are in the drawer")
