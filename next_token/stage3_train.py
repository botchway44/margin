"""Stage 3: train the balloon-room judge.

Story recap (see notes):
  - Every letter has an ADDRESS (a short list of numbers). At the start
    they are random -- like balloons floating in random spots.
  - The JUDGE averages the context letters' addresses into a POOL, then
    scores every letter by how well its address lines up with the pool.
    Scores become PERCENTAGES (that's the softmax).
  - TRAINING = a daily quiz: show a slice (context + real next letter),
    measure the mistake (LOSS), then nudge every address a tiny bit in
    the direction that would make the correct letter score higher.
    Thousands of nudges drag the random balloons into place.

Run:
    python3 stage3_train.py
Knobs at the bottom of the file: LR, STEPS, D, SEED, and TEXT.
"""
import random, math

# ---------------------------------------------------------------- story ----
# More data = the model sees more slices. Short sentences on purpose.
TEXT = ("the cat sat on the mat. the dog ran to the cat. "
        "the cat and the dog are friends. the friends sat on the mat. "
        "the mat is soft and the cat is happy. the dog is big. "
        "the cat is small. one day the dog found a ball. "
        "the ball was red and the cat wanted the ball. "
        "the dog gave the ball to the cat. the cat played with the ball. "
        "the dog slept on the mat. the end.")

# ------------------------------------------------- stage 1: text to ids ----
chars = sorted(set(TEXT))
to_id = {c: i for i, c in enumerate(chars)}
to_ch = {i: c for i, c in enumerate(chars)}
V = len(chars)          # how many letters (balloons) we have
D = 4                   # room size: how many numbers in each address

# ------------------------------------------------- random balloons first ---
random.seed(0)
emb = [[random.uniform(-1, 1) for _ in range(D)] for _ in range(V)]

def pool_of(ids):
    """Average the context letters' addresses -> one pool address."""
    return [sum(emb[i][k] for i in ids) / len(ids) for k in range(D)]

def shares_of(scores):
    """Turn raw scores into percentages that add up to 100%."""
    m = max(scores)
    e = [math.exp(s - m) for s in scores]
    t = sum(e)
    return [x / t for x in e]

def predict(context):
    """The judge: context string -> {letter: percent}."""
    ids = [to_id[ch] for ch in context]
    pool = pool_of(ids)
    scores = [sum(pool[k] * emb[c][k] for k in range(D)) for c in range(V)]
    return dict(zip(chars, shares_of(scores)))

def loss_on(context, target):
    """Mistake size: -log(percent given to the true letter).
    10% guess -> loss ~2.3.  90% guess -> loss ~0.1."""
    return -math.log(predict(context)[target])

# ------------------------------------------------------- stage 3: the quiz -
def one_quiz_step(step):
    """One turn of the guitar peg: quiz, measure, nudge."""
    i = random.randrange(len(TEXT) - 3)
    context, target = TEXT[i:i + 3], TEXT[i + 3]
    ids = [to_id[ch] for ch in context]
    L = len(ids)
    pool = pool_of(ids)
    shares = [predict(context)[c] for c in chars]
    tgt = to_id[target]

    # Nudge instructions, in plain terms:
    #   - pull the true letter's address toward the pool
    #   - push the over-loved wrong letters a little away
    #   - give the context letters a tiny nudge too (they build the pool)
    weighted = [sum(shares[j] * emb[j][k] for j in range(V))
                for k in range(D)]
    for j in range(V):
        for k in range(D):
            direct = (shares[j] - (1 if j == tgt else 0)) * pool[k]
            via_pool = (weighted[k] - emb[tgt][k]) / L if j in ids else 0.0
            emb[j][k] -= LR * (direct + via_pool)
    return -math.log(shares[tgt])

def report(tag):
    """Snapshot: average loss over ALL slices + what the judge believes."""
    avg = sum(loss_on(TEXT[i:i+3], TEXT[i+3]) for i in range(len(TEXT) - 3))
    avg /= (len(TEXT) - 3)
    top = sorted(predict("cat").items(), key=lambda kv: -kv[1])[:3]
    print(f"{tag:12s} avg loss {avg:.2f} | after 'cat': " +
          ", ".join(f"{c} {p*100:.0f}%" for c, p in top))

# ------------------------------------------------------------------- run ----
LR = 0.1
STEPS = 3000

print(f"letters: {V}, address size: {D}, story slices: {len(TEXT)-3}")
print()
report("start")
for step in range(1, STEPS + 1):
    loss = one_quiz_step(step)
    if step in (1, 2, 10, 100, 500, 1000, 3000):
        report(f"step {step}")

# ------------------------------------------------------- final test: quiz --
print("\nfinal quiz -- every slice, judge vs truth:")
ok = 0
for i in range(len(TEXT) - 3):
    context, target = TEXT[i:i+3], TEXT[i+3]
    best = max(predict(context), key=predict(context).get)
    mark = "OK " if best == target else "BAD"
    ok += best == target
    print(f"  {context!r:8s} -> judge says {best!r}, truth {target!r}  {mark}")
print(f"score: {ok}/{len(TEXT)-3}")

# ------------------------------------------------------------ generation ---
def generate(prompt, n, temperature=1.0):
    """Pick the next letter by rolling the percentages like a spinner.
    temperature < 1 -> safer picks, > 1 -> wilder picks."""
    out = prompt
    for _ in range(n):
        shares = predict(out[-3:])
        items = [(c, p ** (1 / temperature)) for c, p in shares.items()]
        tot = sum(p for _, p in items)
        r, acc = random.random() * tot, 0.0
        pick = items[-1][0]
        for c, p in items:
            acc += p
            if r < acc:
                pick = c
                break
        out += pick
    return out

print()
random.seed(1)
print("generated (temperature 1.0):", repr(generate("the", 40)))
random.seed(2)
print("generated (temperature 0.5):", repr(generate("the", 40)))

# ----------------------------------------------------------------- knobs ----
# Try changing these and re-running:
#   LR    = 0.01 (tiny peg turns, wobbly)  or 0.3 (big turns, overshoot)
#   STEPS = 500 (few turns, half-learned) or 10000 (patient)
#   D     = 2 (cramped room) or 8 (big room)
#   TEXT  = your own sentence! The model only knows what you feed it.
