# WebGallery

一个纯前端静态相册项目，支持两种使用方式：

- 本地文件夹模式：照片在用户本地文件夹，浏览器负责处理；
- 预构建模式：照片在服务器上，需要先用 Node 脚本预处理，提取元数据和生成缩略图。

本项目为无后端架构，本地文件夹模式下照片分析全程在本机完成，这意味着它和常见需要先上传再分析、再同步的产品相比，隐私边界更清晰，尤其适合不希望私人照片离开本地设备的场景。

同时，我们也提供了预构建模式，给需要对外展示照片的用户一个轻量化方案。

## 功能特点

- 时间视图（`#/time`）：按拍摄时间倒序展示，使用 justified layout 自动排版。
- 地图视图（`#/map`）：读取照片 GPS 信息，用 Leaflet + Supercluster 聚合展示。
- 旅程视图（`#/travel`）：智能推断“家”的位置，按距离、时长、张数等参数生成出行记录。
- 本地模式：递归读取用户文件夹，多线程处理照片，1000 张照片 5s 内开始浏览^[随设备性能和照片尺寸变化]。
- 缓存保存：本地模式下可回写 thumbs/ 和 data.json，后续直接复用。

## 目录结构

```text
dist/
  index.html          页面结构
  style.css           样式
  app.js              主逻辑：三种视图 + 本地模式入口
  local-processor.js  浏览器端目录扫描、EXIF 解析、缩略图生成、缓存保存

workspace/
  build.js            本地预构建脚本
  settings.json       源目录与输出目录配置
  package.json        构建依赖
  package-lock.json   构建依赖锁定

photos/
  *.jpg/png/...       原始照片/包含照片的子文件夹
  data.json           浏览器本地模式保存后的缓存
  thumbs/             浏览器本地模式保存后的缩略图缓存
```

## 工作模式

根据照片文件夹 photos 的来源，网站分为下面两种工作模式。

### 1. 本地文件夹模式

用户在浏览器中选择本地照片文件夹。

1. 浏览器调用 File System Access API 选择文件夹。
2. 递归扫描支持的图片格式，然后开始全量处理。
3. 进入时间视图时只对可见区域附近的图片做懒加载。
4. 处理内容包括 EXIF 解析、缩略图生成、原图 URL 创建。
5. 结果保存到照片文件夹的 data.json 和 thumbs/。

### 2. 预构建模式

服务器提供照片数据，用户访问网页直接浏览。

1. build.js 递归扫描照片目录。
2. 读取 EXIF，提取拍摄时间和 GPS。
3. 用 sharp 生成 400px 以内的 WebP 缩略图。
4. 输出到 thumbs/ 和 data.json。
5. 页面启动后直接 fetch data.json 渲染相册。

如果选中的目录里已经存在 data.json 和 thumbs/，页面会优先按已有数据加载，只处理新增文件或残缺条目。

## 环境要求

### 构建端

- Node.js 18 及以上版本，支持 ES Module 和 worker_threads。

### 浏览器端

- 现代 Chromium 浏览器，支持 File System Access API，推荐最新版 Chrome 或 Edge。
- 如果只是查看预构建后的静态页面，不要求文件夹访问能力。

## 快速开始

### 准备

在项目根目录安装依赖：

```bash
npm install
```

设置好 workspace/settings.json 中的照片路径和数据输出路径，然后运行构建：

```bash
cd workspace
node build.js
```

产物：

- photos/data.json
- photos/thumbs/*.webp

### 运行

- 如果要使用服务器的照片（同时支持使用本地照片）：
  - 确认 photos/ 和 dist/ 在同一文件夹下，然后在根目录启动静态服务器，访问 `./dist/`。
  - 网页端对服务器的照片目录是只读的，不会修改照片、文件夹结构，也不保存数据缓存。

- 如果您或您的用户只需要使用本地照片，请直接在 dist/ 目录启动静态服务器。

- 运行静态服务器：
  - `npm run dev`，然后访问：`http://localhost:8000/dist/`。
  - 对于开发者，也可以运行 `npx live-server` 并访问 `http://localhost:8080/dist/`。

---

## 数据格式

data.json 中包括 photos 数组和 config 对象两部分。

### data.json 中的 photos 数组

一条 photos 记录格式如下：

```json
{
  "id": "0000008c4dda9a44",
  "timestamp": 1718939656,
  "lat": 22.527119444444445,
  "lon": 113.031525,
  "width": 4000,
  "height": 5328,
  "sizeBytes": 9194970,
  "thumb": "./thumbs/0000008c4dda9a44.webp",
  "raw": "DSC04825.JPG",
  "exif": {
    "make": "SONY",
    "model": "ILCE-7C",
    "lensModel": "E 28-200mm F2.8-5.6 A071",
    "gpsAltitude": 18.780840713483848,
    "focalLength": 61,
    "focalLengthIn35mm": 61,
    "fNumber": 4,
    "exposureTime": 0.008,
    "iso": 12800,
    "exposureCompensation": 2.3,
    "software": "ILCE-7C v2.00",
    "mimeType": "image/jpeg"
  }
}
```

字段说明：

- id：照片唯一标识。预构建模式使用稳定哈希；本地模式优先基于文件大小和文件头尾采样生成内容指纹，取不到时才回退到路径哈希。
- timestamp：Unix 时间戳，优先使用 EXIF 拍摄时间；没有或解析失败时回退到文件时间。
- lat、lon：GPS 坐标，没有则为 null。
- width、height：原图显示尺寸，已考虑 EXIF 旋转方向；本地模式在图片真正处理前可能先用占位值。
- sizeBytes：原图文件大小，单位为字节；未知时为 null。
- thumb：缩略图相对路径。预构建模式下相对于 data.json 所在目录解析；本地模式未保存缓存前可能为空字符串，运行时会替换成 blob URL 预览。
- raw：原图相对路径。预构建模式下相对于 data.json 所在目录解析；本地模式运行时通常会替换成 blob URL。
- exif：精简后的 EXIF 信息对象；没有可用 EXIF 时为 null。当前保存的字段包括：
  - make（相机制造商）
  - model（相机型号）
  - lensModel（镜头型号）
  - gpsAltitude（GPS 海拔）
  - focalLength（焦距）
  - focalLengthIn35mm（35mm 等效焦距）
  - fNumber（光圈值）
  - exposureTime（曝光时间）
  - iso（ISO 感光度）
  - exposureCompensation（曝光补偿）
  - software（软件版本）
  - mimeType（文件类型）

### data.json 中的 config 对象

config 对象保存了该照片文件夹的配置参数：

```json
{
  "journey": {
    "params": {
      "homeRadius": 30,
      "minDist": 50,
      "minDuration": 0,
      "minPhotos": 3,
      "maxGap": 24,
      "homeLat": 23.045470805973885,
      "homeLon": 113.39099464817798
    },
    "selectedHome": {
      "groupId": "天河区:23.05,113.39"
    },
    "manualSelectedHome": {
      "groupId": "天河区:23.05,113.39"
    },
    "homeCandidates": [
      {
        "groupId": "天河区:23.05,113.39|23.14,113.33"
      },
      {
        "groupId": "新泉乡:27.47,114.16"
      }
    ],
    "cityGroups": [
      {
        "id": "天河区:23.05,113.39|23.14,113.33",
        "cityName": "天河区",
        "coordinates": [
          {
            "lat": 23.045470805973885,
            "lon": 113.39099464817798,
            "count": 123
          },
          {
            "lat": 23.144595438121055,
            "lon": 113.32869236675701,
            "count": 123
          }
        ],
        "lat": 23.095033122047468,
        "lon": 113.3598435074675,
        "radiusKm": 6.366148912157107,
        "count": 246
      }
    ],
    "cityCache": [
      {
        "key": "27.47,114.16",
        "groupId": "新泉乡:27.47,114.16",
        "cityName": "新泉乡"
      },
      {
        "key": "23.14,113.33",
        "groupId": "天河区:23.14,113.33",
        "cityName": "天河区"
      }
    ],
    "journeyCityCache": [
      {
        "key": "22.19,113.54|r2.8|1",
        "groupId": "澳門:22.19,113.54",
        "cityName": "澳門"
      }
    ]
  }
}
```

字段说明：

- journey：旅程视图相关的全部持久化配置。
- params：当前旅程识别参数快照。字段包括：
  - homeRadius：判定“家”附近照片的半径，单位为 km。
  - minDist：一次出行距离“家”的最小距离，单位为 km。
  - minDuration：一次出行的最小时长，单位为小时。
  - minPhotos：一次出行至少需要包含的照片数。
  - maxGap：相邻照片允许的最大时间间隔，单位为小时；超过后会切分为不同旅程。
  - homeLat、homeLon：当前选中“家”的中心坐标；未确定时为 null。
- selectedHome：当前实际用于旅程识别的“家”位置引用，格式为 `{ "groupId": string }`；未选择时为 null。
- manualSelectedHome：用户手动指定的“家”位置引用，格式与 selectedHome 相同；未手动指定时为 null。
- homeCandidates：候选“家”位置列表。每项只保存一个 `{ "groupId": string }` 引用，实际内容在 cityGroups 中展开。
- cityGroups：地点分组的完整定义表。每项字段包括：
  - id：地点分组唯一标识，由城市名和归一化坐标组合而成。
  - cityName：地点名称；无法解析时通常为“未知地点”。
  - coordinates：该地点分组下合并后的坐标点列表；每项包含 lat、lon、count。
  - lat、lon：该地点分组的代表中心点坐标，通常取中位数位置。
  - radiusKm：组内各坐标点到中心点的最大距离，单位为 km。
  - count：该地点分组累计关联的照片数。
- cityCache：普通地点解析缓存。每项字段包括 key、groupId、cityName，其中 key 通常是归一化后的坐标键。
- journeyCityCache：旅程标题和旅程地点解析缓存。结构与 cityCache 相同，但 key 包含额外上下文，例如半径或天数。

### reverse-geocode.js

本项目内置了这份轻量级逆地理编码表，包括 cities 和 provinces 数组，用于离线或远程逆地理服务失败时的回退。

当前逆地理请求命中顺序为:
  - 缓存（data.json 中 config.cityCache）
  - 内置表（cities -> provinces）
  - 远程逆地理接口
  - “未知地点”

## 图片格式

本地文件夹模式（对应 local-processor.js）和预构建模式（build.js）支持范围一致，包括：

- .jpg
- .jpeg
- .png
- .heic
- .heif
- .avif

## 实现说明

### workspace/build.js

- 负责离线预处理。
- 使用 worker_threads 并行处理图片。
- 使用 exifr 读取 EXIF。
- 使用 sharp 生成缩略图并自动按 EXIF 方向旋转。

### dist/app.js

- 页面入口。
- 负责时间、地图、旅程三种视图的渲染与切换。
- 优先加载 data.json；加载失败时显示本地模式引导。
- 管理本地模式与预构建模式的状态切换。
- 本地模式下，data.json 中的 config 会直接保存在 data.json 内。

### dist/local-processor.js

- 负责浏览器端预处理。
- 递归扫描目录，复用已有缓存。
- 在浏览器里解析 EXIF、生成缩略图。
- 维护 data.json 与 thumbs/ 缓存，并在浏览器里完成 EXIF 解析和缩略图生成。

## 已知限制

- 本地文件夹模式依赖浏览器能力，不适用于 Safari 和大多数移动端浏览器。
- 地图和旅程视图只对带 GPS 的照片有效。
- 旅程识别是启发式规则，不是严格的地理轨迹分析。

## 适合的使用场景

- 个人照片归档浏览。
- 家庭旅行照片回顾。
- 本地离线相册整理。
- 将照片目录快速转成可部署的静态网页。

## 附录

### 撤回按文件夹整理照片

测试时，可用以下命令把当前工作目录下的照片全部移到根目录，并删除空的子文件夹（如有更多的照片格式请在 `jpg|jpeg|png` 中补充）。

**注意：此命令不会删除文件，但可能破坏文件名和当前目录文件结构！请检查当前目录是否正确并备份重要数据。**

```powershell
# 1. 获取所有子文件夹中的照片（排除当前根目录）
$photos = Get-ChildItem -Recurse -File | Where-Object { $_.Extension -match '(?i)\.(jpg|jpeg|png)$' -and $_.DirectoryName -ne $PWD.Path }

# 2. 移动照片，如果遇到同名文件，自动追加随机后缀以防覆盖丢失
foreach ($p in $photos) {
    $dest = Join-Path $PWD.Path $p.Name
    if (Test-Path $dest) {
        $newName = $p.BaseName + "_" + [guid]::NewGuid().ToString().Substring(0,5) + $p.Extension
        $dest = Join-Path $PWD.Path $newName
    }
    Move-Item -Path $p.FullName -Destination $dest
}

# 3. 自下而上（按路径长度倒序）清理所有空文件夹
Get-ChildItem -Directory -Recurse | 
    Sort-Object -Property @{Expression={$_.FullName.Length}; Descending=$true} | 
    Where-Object { (Get-ChildItem -Path $_.FullName -Force).Count -eq 0 } | 
    Remove-Item
```

### 地理距离算法

涉及地理距离的计算统一采用 [Haversine 公式](https://zh.wikipedia.org/wiki/%E5%8D%8A%E6%AD%A3%E7%9F%A2%E5%85%AC%E5%BC%8F)，homeRadius、minDist 以及 cityGroups.radiusKm 都基于这套算法。

$$
R = 6371\ \text{km}
$$

$$
\Delta \varphi = \varphi_2 - \varphi_1, \qquad \Delta \lambda = \lambda_2 - \lambda_1
$$

$$
a = \sin^2\left(\frac{\Delta \varphi}{2}\right) + \cos(\varphi_1)\cos(\varphi_2)\sin^2\left(\frac{\Delta \lambda}{2}\right)
$$

$$
c = 2\operatorname{atan2}(\sqrt{a}, \sqrt{1-a})
$$

$$
d = R \cdot c
$$

其中 $d$ 为两点球面距离，$\varphi$ 为纬度弧度，$\lambda$ 为经度弧度。

注：Haversine 公式假设地球是一个完美的圆球体，每千米产生 3-5 米的误差；如需更高精度可以考虑 Vincenty 公式。

### EXIF 中坐标与地图显示坐标换算

照片 EXIF 中的 lat、lon 默认按 WGS84 处理，这是 GPS 设备最常见的原始地理坐标系；但地图视图当前使用的是高德底图，其公开地图语义对应 GCJ-02。为了让照片 pin 和高德底图对齐，地图渲染前会先把 WGS84 坐标换算成 GCJ-02；原始 lat、lon 字段本身不会被改写，旅程识别、距离计算和配置持久化仍继续使用原始值。

换算逻辑采用国内 Web 地图常见的一套椭球扰动近似公式：先判断坐标是否位于中国大陆范围外，若超出范围则直接返回原值；若位于范围内，则分别计算纬度偏移量和经度偏移量，再结合 Krasovsky 1940 椭球参数修正，得到最终的 GCJ-02 坐标。

判定范围如下：

$$
72.004 \leq \lambda \leq 137.8347, \qquad 0.8293 \leq \varphi \leq 55.8271
$$

其中 $\varphi$ 表示纬度，$\lambda$ 表示经度。超出该范围时，近似认为不发生国测局偏移。

设原始 WGS84 坐标为 $(\varphi, \lambda)$，先构造中间量：

$$
x = \lambda - 105, \qquad y = \varphi - 35
$$

然后分别计算纬度和经度方向的扰动函数：

$$
\Delta \varphi_0 = -100 + 2x + 3y + 0.2y^2 + 0.1xy + 0.2\sqrt{|x|}
$$

$$
\Delta \varphi_0 \mathrel{+}= \frac{2}{3}\left(20\sin(6\pi x) + 20\sin(2\pi x) + 20\sin(\pi y) + 40\sin\left(\frac{\pi y}{3}\right) + 160\sin\left(\frac{\pi y}{12}\right) + 320\sin\left(\frac{\pi y}{30}\right)\right)
$$

$$
\Delta \lambda_0 = 300 + x + 2y + 0.1x^2 + 0.1xy + 0.1\sqrt{|x|}
$$

$$
\Delta \lambda_0 \mathrel{+}= \frac{2}{3}\left(20\sin(6\pi x) + 20\sin(2\pi x) + 20\sin(\pi x) + 40\sin\left(\frac{\pi x}{3}\right) + 150\sin\left(\frac{\pi x}{12}\right) + 300\sin\left(\frac{\pi x}{30}\right)\right)
$$

接着使用椭球参数：

$$
a = 6378245.0, \qquad e^2 = 0.00669342162296594323
$$

$$
	ext{rad} = \frac{\varphi \pi}{180}, \qquad m = 1 - e^2\sin^2(\text{rad}), \qquad \sqrt{m} = \sqrt{m}
$$

将扰动量从投影近似值换算回经纬度角度：

$$
\Delta \varphi = \frac{\Delta \varphi_0 \cdot 180}{\left(\frac{a(1-e^2)}{m\sqrt{m}}\right)\pi}
$$

$$
\Delta \lambda = \frac{\Delta \lambda_0 \cdot 180}{\left(\frac{a}{\sqrt{m}}\cos(\text{rad})\right)\pi}
$$

最终的 GCJ-02 坐标为：

$$
\varphi' = \varphi + \Delta \varphi, \qquad \lambda' = \lambda + \Delta \lambda
$$

这套公式是工程上常用的近似解，足以满足高德底图叠加照片 pin 的显示需求。它的目标是修正底图与标记点之间的系统性偏移，而不是替代更高精度的大地测量计算。