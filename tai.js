const fs = require('fs');
const path = require('path');
const YTDlpWrap = require('yt-dlp-wrap').default;

// Cấu hình đường dẫn
const LINKS_FILE = path.join(__dirname, 'links.txt');
const OUTPUT_DIR = path.join(__dirname, 'mp3_downloads');
const ARCHIVE_FILE = path.join(__dirname, 'downloaded_history.txt');
const YT_DLP_BINARY = path.join(__dirname, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

// Chuẩn hóa chuỗi để so sánh tên bài hát (bỏ dấu, chữ thường, xóa ký tự đặc biệt)
function normalizeName(str) {
    return str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// Đọc danh sách bài hát đã có sẵn trong thư mục mp3_downloads
function getExistingMp3Set(outputDir) {
    const existing = new Set();
    if (!fs.existsSync(outputDir)) {
        return existing;
    }

    const files = fs.readdirSync(outputDir);
    for (const file of files) {
        const fullPath = path.join(outputDir, file);
        if (fs.statSync(fullPath).isFile() && path.extname(file).toLowerCase() === '.mp3') {
            const baseName = path.basename(file, path.extname(file));
            const normalized = normalizeName(baseName);
            if (normalized) {
                existing.add(normalized);
            }
        }
    }
    return existing;
}

// Tạo file lịch sử trống nếu chưa tồn tại
function ensureArchiveFile(archivePath) {
    if (!fs.existsSync(archivePath)) {
        fs.writeFileSync(archivePath, '', 'utf-8');
        console.log('📄 Đã khởi tạo file lịch sử mới:', path.basename(archivePath), '\n');
    }
}

async function main() {
    // Trên Windows, tự chuyển codepage console sang UTF-8 (65001) để hiển thị tiếng Việt
    if (process.platform === 'win32' && process.stdout.isTTY) {
        try {
            const { execSync } = require('child_process');
            execSync('chcp 65001', { stdio: 'ignore' });
        } catch (_) {}
    }

    // 1. Tạo thư mục lưu file mp3 nếu chưa tồn tại
    if (!fs.existsSync(OUTPUT_DIR)) {
        fs.mkdirSync(OUTPUT_DIR);
    }

    // 2. Đọc các file .mp3 đã có trong thư mục mp3_downloads
    const existingMp3Set = getExistingMp3Set(OUTPUT_DIR);
    console.log(`📂 Tìm thấy ${existingMp3Set.size} file .mp3 đã có trong mp3_downloads.\n`);

    // 3. Đảm bảo có file lịch sử trước khi chạy
    ensureArchiveFile(ARCHIVE_FILE);

    // 4. Tự động tải file thực thi yt-dlp mới nhất nếu chưa có
    if (!fs.existsSync(YT_DLP_BINARY)) {
        console.log('Đang tải công cụ yt-dlp mới nhất...');
        await YTDlpWrap.downloadFromGithub(YT_DLP_BINARY);
        console.log('Tải công cụ thành công!\n');
    }

    const ytDlpWrap = new YTDlpWrap(YT_DLP_BINARY);

    // 5. Đọc danh sách link từ links.txt
    if (!fs.existsSync(LINKS_FILE)) {
        console.error('Không tìm thấy tệp links.txt!');
        return;
    }

    const rawData = fs.readFileSync(LINKS_FILE, 'utf-8');
    const links = rawData
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.startsWith('http'));

    console.log(`🔗 Tìm thấy ${links.length} đường link trong links.txt. Bắt đầu kiểm tra...\n`);

    // 6. Kiểm tra từng link và chỉ tải bài chưa có trong mp3_downloads
    for (let i = 0; i < links.length; i++) {
        const url = links[i];
        console.log(`[${i + 1}/${links.length}] Đang kiểm tra: ${url}`);

        try {
            // Lấy trước tiêu đề video với bảng mã UTF-8 chuẩn
            const videoTitle = (await ytDlpWrap.execPromise([
                url,
                '--skip-download',
                '--no-warnings',
                '--encoding', 'utf-8',
                '--print', '%(title)s'
            ], { encoding: 'utf8' })).trim();

            const normalizedTitle = normalizeName(videoTitle);
            const alreadyInFolder = Array.from(existingMp3Set).some(
                existingName =>
                    existingName === normalizedTitle ||
                    (normalizedTitle && existingName.includes(normalizedTitle)) ||
                    (existingName && normalizedTitle.includes(existingName))
            );

            if (alreadyInFolder) {
                console.log(`⏭️  Đã có trong mp3_downloads ("${videoTitle}") -> Bỏ qua!\n`);
                continue;
            }

            console.log(`⬇️  Chưa có -> Đang tải: ${videoTitle}`);
            const output = await ytDlpWrap.execPromise([
                url,
                '--download-archive', ARCHIVE_FILE,
                '--no-overwrites',
                '--encoding', 'utf-8',
                '-x',
                '--audio-format', 'mp3',
                '--audio-quality', '0',
                '--embed-thumbnail',
                '--add-metadata',
                '-o', path.join(OUTPUT_DIR, '%(title)s.%(ext)s')
            ], { encoding: 'utf8' });

            if (output.includes('has already been recorded in the archive')) {
                console.log(`⏭️  Đã ghi trong lịch sử -> Bỏ qua!\n`);
            } else {
                if (normalizedTitle) {
                    existingMp3Set.add(normalizedTitle);
                }
                console.log(`✅ Tải thành công bài ${i + 1}\n`);
            }
        } catch (error) {
            console.error(`❌ Lỗi khi xử lý ${url}:`, error.message, '\n');
        }
    }

    console.log('🎉 Hoàn tất kiểm tra và tải các bài còn thiếu! Lưu tại:', OUTPUT_DIR);
}

main();