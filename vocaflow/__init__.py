import os

# Prevent Windows Anaconda MKL + CTranslate2 dual libiomp5md.dll abort.
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")

__all__ = ["app"]
