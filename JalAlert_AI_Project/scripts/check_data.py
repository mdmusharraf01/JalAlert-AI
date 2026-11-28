import pandas as pd
from pathlib import Path

data = Path("data/cleaned")
for f in sorted(data.glob("*.csv")):
    df = pd.read_csv(f)
    print("\n==", f.name, df.shape)
    print(df.dtypes.to_string())

text = Path("app.py").read_text(encoding="utf-8")
bad = "\u00e2\u20ac" in text or "\u00c3\u2014" in text
print("\nGarbled characters inside app.py:", bad)