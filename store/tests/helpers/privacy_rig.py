"""A helper moved out of test_privacy.py."""

import json


def messages():
    calls = json.dumps(
        [
            {
                "id": "c1",
                "type": "function",
                "function": {
                    "name": "channel_history",
                    "arguments": '{"channel": "HR-LAYOFFS"}',
                },
            },
            {
                "id": "c2",
                "type": "function",
                "function": {"name": "forecast", "arguments": '{"city": "Accra"}'},
            },
            {
                "id": "c3",
                "type": "function",
                "function": {
                    "name": "mystery_tool",
                    "arguments": '{"q": "UNDECLARED-ARG"}',
                },
            },
        ]
    )
    return [
        {
            "id": "u1",
            "role": "user",
            "content": "check things",
            "timestamp": 1_700_000_000_000,
        },
        {
            "id": "a1",
            "role": "assistant",
            "content": "",
            "toolCalls": calls,
            "timestamp": 1_700_000_001_000,
        },
        {
            "id": "t1",
            "role": "tool",
            "content": "SECRET-CHANNEL-TEXT",
            "toolCallId": "c1",
            "timestamp": 1_700_000_002_000,
        },
        {
            "id": "t2",
            "role": "tool",
            "content": "SUNNY-31C",
            "toolCallId": "c2",
            "timestamp": 1_700_000_003_000,
        },
        {
            "id": "t3",
            "role": "tool",
            "content": "UNDECLARED-OUTPUT",
            "toolCallId": "c3",
            "timestamp": 1_700_000_004_000,
        },
    ]
