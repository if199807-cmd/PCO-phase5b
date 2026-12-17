import pymupdf
from pathlib import Path
root = Path(r"docs/report-upgrade/phase5a")
samples = root / "samples"
shots = root / "evidence" / "mupdf"
shots.mkdir(parents=True, exist_ok=True)
needles = ["SERVICE REPORT", "01 本期服务概况", "02 鼠类防制情况", "03 飞虫防制情况", "04 重点设备监测分析", "05 检核问题改善追踪", "改善前后照片", "内部候选", "无有效监测数据", "真实零值", "未纳入正式稿", "XICO"]
for pdf in sorted(samples.glob("*.pdf")):
    doc = pymupdf.open(pdf)
    print(f"\n== {pdf.name} pages={doc.page_count} ==")
    hits = {name: [] for name in needles}
    for index, page in enumerate(doc):
        text = page.get_text()
        for name in needles:
            if name in text:
                hits[name].append(index + 1)
        if index < 3 or any(name in text for name in ["02 鼠类", "03 飞虫", "04 重点", "05 检核", "改善前后"]):
            preview = " | ".join(line.strip() for line in text.splitlines() if line.strip())[:180]
            print(f"p{index+1}: {preview}")
    print("hits", {key: value for key, value in hits.items() if value})
    if pdf.name == "专业标准版月报.pdf":
        wanted = {}
        for index, page in enumerate(doc):
            text = page.get_text()
            for key, label in [("cover", "SERVICE REPORT"), ("overview", "01 本期"), ("rodent", "02 鼠类"), ("fly", "03 飞虫"), ("device", "04 重点"), ("issue", "05 检核")]:
                if label in text and key not in wanted:
                    wanted[key] = index
        for key, index in wanted.items():
            pix = doc[index].get_pixmap(matrix=pymupdf.Matrix(1.4, 1.4), alpha=False)
            pix.save(shots / f"standard-{key}-p{index+1}.png")
            print("saved", key, index + 1)
    doc.close()
