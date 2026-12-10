"""Tests for mask_sensitive: hide secret values, keep labels and surrounding text."""

import pytest

from chatstore.mask_sensitive import MASK, mask_sensitive


def test_password_with_value_is_masked() -> None:
    """A password label followed by a value should have the value hidden."""
    assert mask_sensitive("My password is hunter2, always run the tests first.") == \
           "My password is [hidden], always run the tests first."


def test_pin_with_separator_is_masked() -> None:
    """PIN with a separator should have the value hidden."""
    assert mask_sensitive("PIN - 4821") == "PIN - [hidden]"
    assert mask_sensitive("PIN #4821") == "PIN #[hidden]"


def test_social_security_number_is_masked() -> None:
    """Social security number should be masked."""
    assert mask_sensitive("Social security: 123-45-6789") == "Social security: [hidden]"


def test_date_of_birth_multi_token_is_masked() -> None:
    """Date of birth with multiple tokens should be masked."""
    assert mask_sensitive("Date of birth 4 May 1990.") == "Date of birth [hidden]"


def test_card_number_is_masked() -> None:
    """Card number with spaces should be masked."""
    assert mask_sensitive("Card: 4111 1111 1111 1111") == "Card: [hidden]"


def test_api_key_like_token_is_masked() -> None:
    """Long mixed alphanumeric token should be masked."""
    token = "abc123def456ghi789jkl012"
    assert mask_sensitive(f"Token: {token}") == f"Token: {MASK}"


def test_prefixed_token_is_masked() -> None:
    """Token with known prefix should be masked."""
    assert mask_sensitive("sk-abcdefghijklmnopqrstuvwxyz") == MASK


def test_password_without_value_unchanged() -> None:
    """Password with no value should remain unchanged."""
    text = "Always run the password reset tests before merging."
    assert mask_sensitive(text) == text


def test_passwords_plural_unchanged() -> None:
    """Plural passwords with no value should remain unchanged."""
    text = "Never store passwords in plain text."
    assert mask_sensitive(text) == text


def test_pin_without_separator_unchanged() -> None:
    """PIN followed by a plain word (no separator) should remain unchanged."""
    text = "my PIN entry screen needs 6 digits"
    assert mask_sensitive(text) == text


def test_passport_without_value_unchanged() -> None:
    """Passport with no value should remain unchanged."""
    text = "run flutter doctor"
    assert mask_sensitive(text) == text


def test_idempotent() -> None:
    """Masking twice should give the same result as masking once."""
    text = "My password is hunter2, always run the tests first."
    once = mask_sensitive(text)
    twice = mask_sensitive(once)
    assert once == twice


def test_empty_string() -> None:
    """Empty string should return empty string."""
    assert mask_sensitive("") == ""


def test_two_secrets_in_one_sentence() -> None:
    """Two secrets in one sentence should both be masked."""
    text = "My password is hunter2 and my pin is 1234."
    result = mask_sensitive(text)
    assert result.count(MASK) == 2


def test_uppercase_label_is_masked() -> None:
    """Uppercase label should still be masked."""
    assert mask_sensitive("PASSWORD: secret123") == "PASSWORD: [hidden]"


def test_ghana_card_number_is_masked() -> None:
    """Ghana card number should be masked."""
    assert mask_sensitive("Ghana card: GHA-123456789-0") == "Ghana card: [hidden]"


def test_social_label_is_masked() -> None:
    """Social security number with 'social' label should be masked."""
    assert mask_sensitive("Social: 123-45-6789") == "Social: [hidden]"


def test_space_value_label_is_masked() -> None:
    """Labels followed by space and value containing digit should be masked."""
    assert mask_sensitive("ssn 123-45-6789") == "ssn [hidden]"


def test_email_is_masked() -> None:
    """Email addresses should be masked."""
    assert mask_sensitive("email me at alice@example.com please") == "email me at [hidden] please"


def test_phone_like_run_is_masked() -> None:
    """Phone-like runs of 9+ digits with spaces or dashes should be masked."""
    assert mask_sensitive("call 0244 123 456 now") == "call [hidden] now"
    assert mask_sensitive("call +233 24 412 3456 now") == "call +[hidden] now"


def test_env_var_password_is_masked() -> None:
    """Environment variable passwords should be masked."""
    assert mask_sensitive("DB_PASSWORD=Kumasi55") == "DB_PASSWORD=[hidden]"


def test_mysql_password_is_masked() -> None:
    """MySQL-style password glued to flag should be masked."""
    assert mask_sensitive("mysql -u root -pKumasi55") == "mysql -u root -p[hidden]"


def test_deploy_key_is_masked() -> None:
    """Deploy key with 'is' separator should be masked."""
    assert mask_sensitive("the deploy key is passw0rd") == "the deploy key is [hidden]"


def test_flutter_doctor_unchanged() -> None:
    """Flutter doctor command should remain unchanged."""
    text = "Always run flutter doctor before building"
    assert mask_sensitive(text) == text


def test_bp_on_line_unchanged() -> None:
    """BP on line should remain unchanged."""
    text = "Set a bp on line 40"
    assert mask_sensitive(text) == text


def test_pin_13_for_led_unchanged() -> None:
    """PIN 13 for LED should remain unchanged."""
    text = "Use pin 13 for the LED"
    assert mask_sensitive(text) == text


def test_idempotent_all_examples() -> None:
    """Masking twice should give the same result as masking once for all examples."""
    examples = [
        "Social: 123-45-6789",
        "passport number GHA-123456789-0",
        "ssn 123-45-6789",
        "email me at alice@example.com please",
        "call 0244 123 456 now",
        "DB_PASSWORD=Kumasi55",
        "mysql -u root -pKumasi55",
        "the deploy key is passw0rd",
        "Always run flutter doctor before building",
        "Set a bp on line 40",
        "Use pin 13 for the LED",
        "My password is hunter2, always run the tests first.",
        "PIN - 4821",
        "PIN #4821",
        "Social security: 123-45-6789",
        "Date of birth 4 May 1990.",
        "Card: 4111 1111 1111 1111",
        "Token: abc123def456ghi789jkl012",
        "sk-abcdefghijklmnopqrstuvwxyz",
        "Always run the password reset tests before merging.",
        "run flutter doctor",
        "PASSWORD: secret123",
        "Ghana card: GHA-123456789-0",
    ]
    for text in examples:
        once = mask_sensitive(text)
        twice = mask_sensitive(once)
        assert once == twice, f"Not idempotent for: {text!r}"


def test_non_sensitive_glued_forms_unchanged() -> None:
    """Non-sensitive labels with digits should remain unchanged."""
    assert mask_sensitive("Use es2015 and ISO8601 and sha256 and abc123 and v1234 and http2000") == \
           "Use es2015 and ISO8601 and sha256 and abc123 and v1234 and http2000"
    assert mask_sensitive("Build id build4821 failed") == "Build id build4821 failed"
    assert mask_sensitive("Run in node20 with python3123x") == "Run in node20 with python3123x"


def test_card_number_all_digits_hidden() -> None:
    """Card number must lose ALL digits, not just last four."""
    assert mask_sensitive("card number is 4111 1111 1111 1111") == "card number is [hidden]"
    assert mask_sensitive("my card number: 4111-1111-1111-1111") == "my card number: [hidden]"
    assert mask_sensitive("card 4111 1111 1111 1111") == "card [hidden]"


def test_multi_word_value_after_label() -> None:
    """After label with separator, hide up to 6 words until comma/semicolon/period+space."""
    assert mask_sensitive("my password is correct horse battery staple, always run tests") == \
           "my password is [hidden], always run tests"
    assert mask_sensitive("passphrase: correct horse battery staple") == \
           "passphrase: [hidden]"


def test_label_without_separator_unchanged() -> None:
    """Label followed by plain word with no separator stays untouched."""
    assert mask_sensitive("password reset tests") == "password reset tests"
    assert mask_sensitive("the password manager is slow") == "the password manager is slow"


def test_passport_number_hides_whole_token() -> None:
    """Passport number hides the WHOLE token including GHA- prefix."""
    assert mask_sensitive("passport number GHA-123456789-0") == "passport number [hidden]"


def test_must_stay_unchanged() -> None:
    """These must remain unchanged."""
    assert mask_sensitive("Always run the password reset tests") == "Always run the password reset tests"
    assert mask_sensitive("Use pin 13 for the LED") == "Use pin 13 for the LED"
    assert mask_sensitive("Use es2015 and ISO8601") == "Use es2015 and ISO8601"
    assert mask_sensitive("my PIN entry screen needs 6 digits") == "my PIN entry screen needs 6 digits"


def test_two_secrets_multi_word_value_stops_at_next_label() -> None:
    """Multi-word value must stop before next sensitive label so both are masked."""
    text = "My password is hunter2 and my pin is 1234."
    result = mask_sensitive(text)
    assert result.count(MASK) == 2


def test_passphrase_multi_word_stops_at_pin_label() -> None:
    """Multi-word passphrase value must stop before 'pin' label."""
    text = "my passphrase is correct horse battery staple, my pin is 1234"
    result = mask_sensitive(text)
    assert result.count(MASK) == 2


def test_pw_label_with_separator_is_masked() -> None:
    """'pw' label with separator should have value hidden."""
    assert mask_sensitive("my pw is hunter2") == "my pw is [hidden]"
    assert mask_sensitive("pwd: hunter2") == "pwd: [hidden]"


def test_iban_with_separator_is_masked() -> None:
    """IBAN with separator should have value hidden."""
    assert mask_sensitive("iban GB82 WEST 1234 5698 7654 32") == "iban [hidden]"
    assert mask_sensitive("IBAN: GB82WEST12345698765432") == "IBAN: [hidden]"


def test_url_query_secrets_are_masked() -> None:
    """URL query parameters with secret keys should have values hidden."""
    assert mask_sensitive("https://x.com/a?api_key=abc123&page=2") == "https://x.com/a?api_key=[hidden]&page=2"
    assert mask_sensitive("https://x.com/a?token=abc123") == "https://x.com/a?token=[hidden]"
    assert mask_sensitive("https://x.com/a?password=abc123") == "https://x.com/a?password=[hidden]"
    assert mask_sensitive("https://x.com/a?secret=abc123") == "https://x.com/a?secret=[hidden]"
    assert mask_sensitive("https://x.com/a?access_token=abc123") == "https://x.com/a?access_token=[hidden]"


def test_non_sensitive_text_unchanged() -> None:
    """Text that should not be masked remains unchanged."""
    assert mask_sensitive("Always run the password reset tests") == "Always run the password reset tests"
    assert mask_sensitive("Use pin 13 for the LED") == "Use pin 13 for the LED"
    assert mask_sensitive("the pw reset page") == "the pw reset page"
    assert mask_sensitive("https://x.com/a?page=2&sort=asc") == "https://x.com/a?page=2&sort=asc"