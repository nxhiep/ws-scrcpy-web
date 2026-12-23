# Fork của ws-scrcpy-web: kéo-thả file

Khác bản gốc [bilbospocketses/ws-scrcpy-web](https://github.com/bilbospocketses/ws-scrcpy-web) ở hai điểm.

**Thả file vào màn hình đang chiếu:**

- File `.apk`: cài lên điện thoại (`adb install -r`, giữ dữ liệu app).
- File khác: lưu vào điện thoại. Ảnh vào `Pictures`, video vào `Movies`, còn lại vào `Download`. Trùng tên thì thêm số, không ghi đè.

Mã chính ở `src/app/googDevice/fileDrop/` và `src/server/goog-device/savedFiles.ts`.

**Chạy được sau CDN (Cloudflare) khi bật đăng nhập:** bản gốc trả trang đăng nhập cho cả file `.js`/`.css`, CDN lưu lại và nút connect hỏng. Bản này trả 401 kèm `no-store` (`src/server/auth/AuthGate.ts`), và địa chỉ các file có mã phiên bản (`fork/assetUrls.mjs`).

Nhánh dùng là `apk`. Nhánh `main` là bản chụp của bản gốc lúc fork, không dùng.

## Phiên bản

Bản gốc `X.Y.Z` thành `X.Y.(Z×100 + n)`: 0.5.13 → 0.5.1301, 0.5.1302. Chỉ có bản Linux x86_64. Mã nguồn đầy đủ của từng bản nằm trong `source.tar.gz` của bản phát hành đó.

Bản fork mặc định tự cập nhật từ `nxhiep`. Máy đang chạy bản gốc: đổi **github owner** thành `nxhiep` trong Settings → Updates rồi cập nhật.

## Tự phát hành

`.github/workflows/fork-release.yml` chạy mỗi ngày: có bản gốc mới thì ghép, test, build rồi phát hành. Push vào `apk` hoặc bấm chạy tay cũng phát hành một bản. Các workflow của bản gốc phải **tắt** trên fork (đừng xoá file, sẽ xung đột khi ghép).

GitHub tắt lịch sau 60 ngày repo không có hoạt động. Bật lại:

```bash
gh workflow enable fork-release.yml -R nxhiep/ws-scrcpy-web
```

## Khi có issue "Ghép … thất bại"

Nếu do xung đột hoặc test đỏ, ghép bằng tay rồi push, bản mới sẽ tự phát hành:

```bash
git fetch https://github.com/bilbospocketses/ws-scrcpy-web.git refs/tags/v0.5.14
git merge FETCH_HEAD
npm ci && npm run lint && npx tsc --noEmit && npm test
git push origin apk
```
