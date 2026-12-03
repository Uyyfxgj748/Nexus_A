from pathlib import Path
import fitz
src = Path('attached_assets/auditoria_hitomi_nexus_1787164822106.pdf')
out = Path('.agents/outputs/hitomi-audit-pages')
out.mkdir(parents=True, exist_ok=True)
doc = fitz.open(src)
print(f'pages={len(doc)}')
for i, page in enumerate(doc):
    pix = page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False)
    path = out / f'page-{i+1:02d}.png'
    pix.save(path)
    print(path)
