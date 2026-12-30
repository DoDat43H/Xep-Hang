# Web & App Xếp Hạng Lớp 10 & Lớp 43 — TC Nông Lâm Nghiệp Bình Dương

**Chi phí: 0đ mãi mãi** với **GitHub Pages + GitHub Actions** (không cần thẻ tín dụng, không bị ngủ đông, có sẵn HTTPS để cài thành App trên Android & iPhone).

- **Nguồn dữ liệu:** `https://nln.phanmemdaotao.edu.vn/Pages/Sims/SubjectMarkOfStudent.aspx?tid=8`
- **Tự động cập nhật:** **12:00 trưa mỗi ngày (GMT+7 / Việt Nam)** (`cron: '0 5 * * *'` UTC).
- **Danh sách:** 231 học sinh (`10A10`–`10A14`) và 9 lớp nghề K43 (`43A`, `43B`, `43C`, `43D`, `43E`, `43F`, `43H`, `43K`, `43M`).
- **Thông tin học sinh & Cách tính điểm:** Hiển thị đầy đủ **Ngày sinh**, **Nơi sinh**, **Giới tính** của từng học sinh, kèm bảng giải thích **Cách tính điểm & Quy tắc xếp hạng** chi tiết (và bảng tách công thức tính điểm trực tiếp cho từng học sinh). Không thu thập SĐT hay CCCD.

---

## Phần 1 — Đưa lên GitHub Pages miễn phí 100% (~3 phút)

1. Đăng nhập GitHub → nhấn **New repository** (tạo repo mới, chế độ **Public** để GitHub Pages miễn phí).
   - Đặt tên ví dụ: `xep-hang-10-43`.
   - Branch mặc định: **`main`**.
2. Giải nén file **`xep-hang-lop10-lop43-github.zip`** và tải **toàn bộ** file & thư mục bên trong lên repo (bao gồm cả thư mục ẩn `.github/`!).
   - *Mẹo:* Nếu tải qua web GitHub không hiện thư mục `.github`, dùng Git hoặc GitHub Desktop (chỉ cần kéo thả thư mục vào GitHub Desktop → Commit → Push).
3. Vào **Settings → Pages**:
   - Mục **Build and deployment → Source**: chọn **`GitHub Actions`**.
4. Vào **Settings → Actions → General**:
   - Kéo xuống **Workflow permissions**: chọn **`Read and write permissions`** → nhấn **Save**.
5. Vào tab **Actions** → chọn workflow **`Cập nhật 12h trưa VN & Xuất bản GitHub Pages`** → nhấn **Run workflow** (chạy thử lần đầu, khoảng 30–60 giây).
6. Xong! Link web chính thức sẽ có dạng:
   `https://<ten-github-cua-ban>.github.io/xep-hang-10-43/`
   - Từ giờ, mỗi **12:00 trưa giờ Việt Nam**, GitHub tự động lấy điểm mới, lưu lịch sử `history/` và cập nhật trang web.
   - Bất kỳ lúc nào muốn cập nhật ngay: vào **Actions → Run workflow**.

---

## Phần 2 — Cài App MIỄN PHÍ lên điện thoại (0đ)

### Cách A: App PWA (Android & iPhone — khuyên dùng, miễn phí 100%)
- **Android (Chrome / Edge):** mở link GitHub Pages → nhấn **`⋮`** → **Cài đặt ứng dụng / Thêm vào màn hình chính**.
- **iPhone / iPad (Safari):** mở link GitHub Pages → nhấn nút **Chia sẻ** → **Thêm vào MH chính**.
- Sau khi cài: có icon riêng trên màn hình, mở toàn màn hình như app thật, có thanh điều hướng dưới đáy, hỗ trợ cache offline.

### Cách B: Tạo file `.apk` Android miễn phí (không cần lên CH Play)
1. Truy cập `https://www.pwabuilder.com/` (miễn phí).
2. Dán link GitHub Pages của bạn → nhấn **Start**.
3. Chọn **Package for stores → Android → Other Android (hoặc Download)** → tải file `.apk` gửi cho bạn bè cài trực tiếp lên Android.

---

## Phần 3 — Về phát hành lên CH Play & App Store

Google và Apple **không cung cấp tài khoản developer miễn phí** để đăng ứng dụng công khai lên kho ứng dụng:
- **Google Play (CH Play):** phí mở tài khoản developer **$25 USD (một lần duy nhất, ~630.000đ)**.
- **Apple App Store:** phí Apple Developer Program **$99 USD / năm (~2.500.000đ / năm)**.

Mã nguồn đã **cấu hình sẵn Capacitor** (`capacitor.config.json` & `package.json`). Nếu sau này bạn mua tài khoản developer, chỉ cần chạy:
```bash
npm install
npx cap add android   # Tạo project Android Studio để xuất .aab nộp CH Play
npx cap add ios       # Tạo project Xcode (cần macOS) để nộp App Store
npx cap sync
```

---

## Chạy thử trên máy tính (tùy chọn)
```bash
python3 server.py     # Mở http://localhost:8080 (tự động cập nhật 12h trưa GMT+7)
python3 scraper.py    # Chạy đồng bộ điểm thủ công
```
