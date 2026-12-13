from PyPDF2 import PdfReader


def get_pdf_page_count(filepath) -> int:
    try:
        reader = PdfReader(filepath)
        return len(reader.pages)
    except Exception:
        return 0


def format_size(size: int) -> str:
    value = float(size)
    for unit in ["B", "KB", "MB", "GB"]:
        if value < 1024:
            return f"{value:.2f} {unit}"
        value /= 1024
    return f"{value:.2f} TB"
