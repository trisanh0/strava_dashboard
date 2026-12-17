"""
Data Manager - Handles loading and cleaning activity data from the Google Sheet.
"""

import pandas as pd
import streamlit as st

from config import SHEET_URL, REQUIRED_COLUMNS, STRING_COLUMNS, NUMERIC_COLUMNS


# --- Data Loading ---
@st.cache_data(ttl=60 * 30)
def load_data() -> pd.DataFrame:
    """Load and clean data from the Google Sheet."""
    try:
        df = pd.read_csv(SHEET_URL)
        df = df.dropna(subset=REQUIRED_COLUMNS)

        df["Date"] = pd.to_datetime(df["Date"])

        for col in STRING_COLUMNS:
            df[col] = df[col].astype(str).str.strip()

        df = df[(df["Team"] != "") & (df["Name"] != "")]

        for col in NUMERIC_COLUMNS:
            df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0)

        return df
    except Exception as e:
        st.error(f"Error loading data: {e}")
        return pd.DataFrame()

