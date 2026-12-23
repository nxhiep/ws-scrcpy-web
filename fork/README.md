# Fork của ws-scrcpy-web: kéo-thả APK

Khác bản gốc [bilbospocketses/ws-scrcpy-web](https://github.com/bilbospocketses/ws-scrcpy-web) một điểm: **thả file `.apk` vào màn hình đang chiếu thì app được cài lên điện thoại** (`adb install -r`, giữ dữ liệu app). Mã chính ở `src/app/googDevice/apkInstall/`.

Nhánh dùng là `apk`. Nhánh `main` là bản chụp của bản gốc lúc fork, không dùng.

## Phiên bản

Bản gốc `X.Y.Z` thành `X.Y.(Z×100 + n)`: 0.5.13 → 0.5.1301, 0.5.1302. Chỉ có bản Linux x86_64. Mã nguồn đầy đủ của từng bản nằm trong `source.tar.gz` của bản phát hành đó.

App chỉ tự cập nhật từ fork này khi `githubOwner` là `nxhiep`.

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
