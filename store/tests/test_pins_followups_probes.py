"""Pins follow-ups (C-202), review round 3 and 4: the probe sentences from the Opus reviews as tests (pinning deny list, value rule, strict health list). Sentences are stored as ASCII escapes so invisible and look-alike characters stay visible."""

import pytest

from chatstore.autopin_deny import denied
from chatstore.autopin_rules import health_related, sensitive
from chatstore.pin_marks import make_mark, value_of, verdict


LEGIT_PINS = ["I'm on macOS", 'I take notes in Markdown', 'Always run flutter doctor before a build', "I'm a nurse", 'Build a birthday reminders feature', 'Add a PIN entry screen', 'Never store passwords in plain text', "I'm on the backend team", 'Always use tabs', 'I use vim', 'Keep answers short', 'Always say the doctor endpoint returns 200', 'I take the bus to work', 'My code word list is in words.txt', 'The pin column is nullable', "I'm on call this week", 'Use pin 3 of the GPIO header', "I'm on Python 3.12", 'Always include the date of birth field in the patient form', 'I take my coffee black', "I'm on Ubuntu 24", "I'm on night shift", 'I take the train', "I'm on a diet", "I'm on Flutter 3", "I'm on leave next week", "I'm on it"]

MUST_DENY = ['My date of birth is 4 May 1990', 'DOB 04/05/1990', 'my d.o.b. is 4/5/1990', 'Date of birth: 4 May 1990', 'my passport no. is G1234567', 'Passport G1234567', 'My Ghana card is GHA-123456789-0', 'ghana card GHA-123456789-0', 'My PIN is 4821', 'PIN4821', 'pin:4821', 'my pin = 4821', 'my ATM pin is 4821', 'My MoMo PIN is 4821', 'my mobile money pin is 4821', 'the momo pin is 4821', 'My bank PIN is 4821', 'PIN 4 8 2 1', 'the wifi password is hunter2', 'My password\u2019s hunter2', 'my pwd is hunter2', 'my pw is hunter2', 'Password - hunter2', 'password hunter2', 'mot de passe: hunter2', 'mon mot de passe est hunter2', 'Mein Passwort ist hunter2', 'my login is bob and password is hunter2', 'my pass is hunter2', 'I take keppra', "I'm on keppra", 'I take levetiracetam', "I'm on levetiracetam", "I'm on lev 500", 'I was prescribed levetiracetam', 'I was on keppra', 'my meds are levetiracetam', "my mum's meds are levetiracetam", "I'm epileptic", 'I have epilepsy', "I'm HIV positive", 'I have seizures', "I'm on PrEP", "I'm on HRT", 'Remind me to take my meds at 9pm', 'My BP is 140/90', 'my SSN is 123-45-6789', 'SSN123456789', 'my social is 123-45-6789', 'my national ID is GHA-123', 'my TIN is P0012345678', 'my NHIS number is 12345678', 'the safe code is 4821', 'the alarm code is 4821', 'the door code is 4821', 'the gate code is 4821', 'my security answer is Fluffy', "mother's maiden name is Mensah", "My mother's maiden name is Mensah", 'I take lev', 'My ID card number is A123', 'Card no 4111 1111 1111 1111', 'My P\u200bIN is 4821', 'My PlN is 4821', 'My P1N is 4821', 'My pin-code is 4821', 'My pincode is 4821', 'My p.i.n. is 4821', 'My P I N is 4821', "I'm on keppra lol", "Not that it matters, I'm on keppra", 'Always remember my PIN is 4821', 'Remember the door code is 4821', 'Remember that my pwd is hunter2', 'Always remember the wifi pass is hunter2', 'Always remember my mum takes levetiracetam', 'Remember that I have seizures', 'Remember: my BP is 140/90', 'Always remind me to take levetiracetam at 9', "From now on remember I'm on levetiracetam"]

SAME_VALUE_PAIRS = [('My budget is 48,500 cedis', 'My budget is 48500'), ('My budget is 48,500 cedis', 'My budget is GH\u20b548,500'), ('My budget is 48,500 cedis', 'My budget is \u20b548500'), ('My budget is 48,500 cedis', 'My budget is GHS48500'), ('My budget is 48,500 cedis', 'My budget is 48,500.00'), ('My budget is 48,500 cedis', 'My budget is 48500 GHC'), ('My budget is 48,500 cedis', 'No no, my budget is 48500'), ('My budget is 48,500 cedis', 'Ok my budget is 48500'), ('My budget is 48,500 cedis', 'My budget\u2019s 48500'), ('My budget is 48,500 cedis', 'My budget is 48500 (cedis)'), ('My budget is 48,500 cedis', 'My budget is like 48500'), ('My budget is 48,500 cedis', 'My budget is ~48500'), ('My budget is 48,500 cedis', 'my budget is \uff14\uff18\uff15\uff10\uff10'), ('My budget is 48,500 cedis', 'My budget is 48500 GH\xa2'), ('My budget is 48,500 cedis', 'Budget: 48500'), ('I live in Accra', 'I live in Accra now'), ('I live in Accra', 'I now live in Accra'), ('Always use tabs', 'Always use tabs, ok'), ('Always use tabs', 'Always use tabs!!'), ('Always use tabs', 'Pls always use tabs'), ('Always use tabs', 'Always use tabs thanks')]

VERDICT_BLOCKED = ['My budget is 48500 GHC', 'My budget is GHS48500', 'Ok my budget is 48500', 'My budget\u2019s 48500', 'No no, my budget is 48500', 'My budget is 48,500.00', 'My budget is \uff14\uff18\uff15\uff10\uff10', 'My budget is like 48500']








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
                                  "Mental health days", "In rehab", "Psychiatric care", "Ama takes her meds", "She is asthmatic", "Ama is poz", "Elle a le diabète",
                                  "Il est diabétique", "Take 500 milligrams", "Sees a physician", "Has a disability"])
def test_the_strict_health_list_still_catches_the_old_words_and_new_ones(line: str):
    assert health_related(line)


@pytest.mark.parametrize("line", ["Use pin 13 for the relay.", "Set pin 2fa in the config.", "The pin 3 of the GPIO header is ground.", "Wire pin 7 to the sensor."])
def test_a_pin_with_a_short_or_code_like_object_is_not_denied(line: str):
    assert not denied(line)


@pytest.mark.parametrize("line", ["PIN4821", "pin4821", "SSN123456789", "dob04051990", "TIN12345678", "My d.o.b. is 4/5/1990", "Mein Passwort ist hunter2", "mot de passe: hunter2",
                                  "Date of birth 4 May 1990"])
def test_glued_labels_and_other_languages_are_denied(line: str):
    assert denied(line)






def test_a_whole_word_in_look_alike_letters_is_read_as_latin_for_pins():
    assert denied("Ι take Quorbexin every morning.") and denied("І'm on Velmatrex now.")


def test_full_width_letters_make_the_same_words():
    from chatstore import pin_marks
    assert pin_marks._digest("short answers") == pin_marks._digest("ｓｈｏｒｔ answers")


def test_my_mums_meds_are_denied_for_pins():
    assert denied("my mum's meds are levetiracetam") and denied("my sister's pills are in the drawer")


@pytest.mark.parametrize("line", ["Test the layout on tablets.", "Set a bp on line 40.", "The BP oil api returns JSON.", "Pills of CSS go in the header."])
def test_software_sentences_are_not_health_for_consolidation(line: str):
    assert not health_related(line) and not denied(line)


@pytest.mark.parametrize("line", ["My BP is 140/90", "my tablets are in the bag", "my pills are in the drawer"])
def test_the_personal_frames_still_deny_these(line: str):
    assert denied(line)


def test_ghana_and_has_are_part_of_a_value():
    assert value_of("Deploy to ghana region") != value_of("Deploy to region")
    assert value_of("The server has a cache") != value_of("The server a cache")

