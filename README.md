# Xuất Hàng Pro — Ứng Dụng Chụp Ảnh Vật Tư, Cây Thư Mục & Mã Vạch (Lưu Vật Tư + Số Lượng)

Ứng dụng Web chạy 100% cục bộ trên máy tính Windows (không cần Internet, không cần cài Node.js hay Python).

## 1. Cách khởi chạy ứng dụng
- **Cách khuyên dùng (Đầy đủ quyền Camera & Tự động ghi thư mục ổ cứng):**
  Nhấp đúp vào file `ChayUngDung.bat` để mở ứng dụng tại địa chỉ `http://localhost:8765` trên Chrome hoặc Microsoft Edge.
- **Cách mở nhanh:**
  Mở trực tiếp file `index.html` bằng trình duyệt Chrome hoặc Edge.

## 2. Kết nối trực tiếp với thư mục Google Drive của bạn (Chỉ làm 1 lần - 1 phút)
Thư mục Google Drive đích đã được gắn sẵn trong ứng dụng:
https://drive.google.com/drive/folders/1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR

### Cách A — Đẩy thẳng từ Web App lên Google Drive (Dùng được trên cả máy tính & điện thoại kho):
1. Mở ứng dụng → Nhấn nút **"☁️ Kết Nối Drive"** trên thanh công cụ trên cùng.
2. Nhấn nút **"📋 1. Copy Mã Cầu Nối"** (mã này chính là nội dung trong file `google-drive-bridge.gs`, đã gắn sẵn ID `1jphKc4fBj88SJUOCrOHgcwEF-wK4m8BR`).
3. Nhấn **"↗️ 2. Mở script.google.com"** (đăng nhập bằng tài khoản Google có quyền ghi vào folder trên) → Tạo **Dự án mới**, dán mã vừa copy vào và bấm Lưu (`Ctrl + S`).
4. Ở góc phải trên, nhấn **Triển khai (Deploy) → Tùy chọn triển khai mới → Ứng dụng web (Web app)**:
   - *Thực thi dưới dạng:* **Tôi (Me)**
   - *Ai có quyền truy cập:* **Bất kỳ ai (Anyone)**
5. Nhấn **Triển khai**, cấp quyền Google Drive, rồi copy đường link `https://script.google.com/macros/s/.../exec` dán vào ô trong ứng dụng → Bấm **"🔌 Kiểm Tra & Lưu Kết Nối"**.
6. Từ lúc đó:
   - **Chụp tới đâu lên Drive tới đó:** Mỗi lần chụp ảnh vật tư `0001`, ứng dụng tự tạo thư mục `[Mã Kiện]/0001/` trong folder Google Drive trên và tải ngầm `anh_01.jpg`, `barcode_0001.png`, `thong_tin_0001.txt` lên ngay lập tức.
   - **Đồng bộ toàn kiện:** Bấm **"☁️ Lưu Lên Google Drive"** để đẩy toàn bộ 50 folder vật tư + `BANG_KE_XUAT_HANG.csv` + `BIEN_BAN_BAN_GIAO.html` lên Drive.

### Cách B — Nếu máy tính đã cài Google Drive for Desktop (Ổ đĩa `G:`):
- Bấm nút **"Ổ cứng"** trên thanh công cụ và chọn trực tiếp thư mục này trong ổ `G:\My Drive\...`.

## 3. Quản lý Rất Nhiều Kiện Hàng & Số Lượng Vật Tư Động (Không cố định 50)
- **Mỗi kiện có số vật tư linh hoạt bất kỳ:** Một kiện có thể có `3` vật tư, `28` vật tư, `50` vật tư hay `300+` vật tư. Thậm chí bạn có thể tạo kiện với **`0` vật tư (số lượng mở)**: trong lúc xếp hàng vào thùng, xếp tới món nào nhấn **`+ Thêm Vật Tư`** (hoặc phím `Insert`) để tạo folder `0001`, `0002`... và chụp ảnh ngay tới đó.
- **Bảng điều khiển `📦 Quản Lý Các Kiện`:**
  - Gom nhóm hàng chục / hàng trăm kiện theo **Đợt xuất / Đơn hàng** (ví dụ `LO-2026-12-15`).
  - **⚡ Tạo Loạt Nhiều Kiện:** Tạo nhanh 1 lần từ `KIEN-001` đến `KIEN-050`.
  - **📂 Nhập 1 File Excel Tổng (Tự tách nhiều kiện):** Chỉ cần file Excel/CSV có cột `Mã kiện`, ứng dụng tự động tách thành đúng bấy nhiêu kiện hàng với số lượng vật tư riêng biệt của từng kiện.
  - **☁️ Đẩy Hàng Loạt Kiện Lên Google Drive / ZIP Đa Kiện:** Tự động tạo cấu trúc chuẩn trên thư mục Google Drive `Xuất Hàng`:
    `Xuất Hàng / [Tên Đợt Xuất] / [Mã Kiện 001..NNN] / [0001..MMMM]` kèm bảng `TONG_HOP_CAC_KIEN.csv` và ảnh mã vạch tổng `barcode_kien_[MaKien].png` cho từng kiện.
- **Chuyển nhanh giữa các kiện:** Dùng nút `◀` / `▶` ngay cạnh tên kiện trên thanh trên cùng.

## 4. Truy Xuất & Đối Soát Dữ Liệu Tức Thì (Cho QC / CSKH / Quản Lý)
- **Trung tâm Tra cứu Toàn kho (`🔎 Tra Cứu Toàn Kho` — Phím tắt `Ctrl + K` hoặc `F4`):**
  - Tìm kiếm xuyên suốt **hàng trăm kiện hàng & hàng vạn vật tư trong < 5ms** theo Mã VT, Tên vật tư, Số Serial/Quy cách, Ghi chú, Người chụp, Khoảng ngày xuất hoặc lọc riêng các mục `⚠️ Thiếu / Lỗi QC`.
  - **🧬 Giải mã ngược từ Ảnh Barcode / QR:** Chọn file ảnh mã vạch hoặc nhấn `Ctrl + V` dán trực tiếp ảnh khách gửi qua Zalo vào cửa sổ tra cứu → tự động giải mã và mở ngay bộ ảnh bằng chứng lúc xuất kho.
  - **👁️ Xem bằng chứng tại chỗ & Tải ảnh chuẩn tên file:** Xem toàn bộ ảnh thực tế + barcode ngay bên cạnh bảng tra cứu, tải trọn bộ ảnh với tên chuẩn (`KIEN-001_0003_VT-0003_anh_01.jpg`) và nhấn `📋 Copy Zalo` để gửi phiếu đối soát cho khách trong 3 giây.
  - **Hồ sơ `BIEN_BAN_BAN_GIAO.html` tương tác:** Bản thân file HTML xuất ra có sẵn thanh tìm kiếm, bộ lọc QC và Lightbox phóng to mọi góc ảnh của từng vật tư.

## 5. Phím tắt thao tác nhanh
- `Ctrl + K` hoặc `F4`: Mở Trung tâm Tra cứu & Đối soát Toàn kho (xuyên mọi kiện).
- `Space` / `Shift + Space`: Chụp ảnh vật tư hiện tại / Tạo thêm vật tư mới & chụp ngay.
- `F3`: Nhảy thẳng tới vật tư tiếp theo chưa chụp ảnh trong kiện.
- `Insert`: Thêm ngay 1 folder vật tư mới tiếp theo vào kiện hiện tại.
- `Alt + →` / `Alt + ←`: Chuyển nhanh sang vật tư tiếp theo / trước đó.
- `F2`: Đưa con trỏ vào ô Tìm kiếm / Quét mã vạch trong kiện đang mở.
- `Esc`: Đóng cửa sổ xem ảnh phóng to hoặc hộp thoại.
