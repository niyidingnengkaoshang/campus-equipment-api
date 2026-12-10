# 校园器材借还系统

一个在本机运行的实验室器材管理项目。可以在浏览器里登记器材、查找可借器材、办理借出和归还，并查看每件器材的借还记录。

## 本地运行

在 Ubuntu 或 WSL 的 Ubuntu 终端进入项目目录，使用 Python 3.11 或更新版本执行以下命令。

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn main:app --port 8000 --reload
```

打开 [器材管理首页](http://127.0.0.1:8000/)。应用首次启动会创建本地 SQLite 数据库。

## 在管理页操作

- 点「登记器材」填写编号、名称和分类。
- 编号栏同时显示器材编号和数据库 ID。例如 `CAM-006.ID5` 中，`CAM-006` 是登记时填写的编号，`5` 是数据库分配的 ID，也是借出接口要用的 `equipment_id`。
- 在列表中搜索器材或按借用状态筛选。可借器材显示「借出」，借出中的器材显示「归还」。
- 点「借还记录」查看某件器材的借用人、借出时间和归还时间。

页面右上角的 [API 文档](http://127.0.0.1:8000/docs) 可以用来练习下面的接口请求。

## 一次借出的流程

1. 在管理页点「借出」并填入借用人，浏览器用 JavaScript 发送 `POST /equipment/{equipment_id}/borrow`。
2. FastAPI 把借用记录写进 SQLite。`equipment` 表保存器材，`loan` 表通过 `equipment_id` 关联器材，`returned_at` 为空表示借用仍在进行。
3. SQLite 的唯一索引只约束未归还的记录。即使两个请求同时借同一件器材，数据库也只允许一笔未归还的借用。
4. 写入成功后，浏览器重新请求 `GET /equipment/overview`，把状态改成「借出中」，按钮变成「归还」。归还时会填写原记录的 `returned_at`，历史记录继续可查。

## 项目结构

| 文件 | 职责 |
| --- | --- |
| `main.py` | 用 FastAPI 定义接口，用 SQLModel 建表并查询 SQLite |
| `static/index.html` | 管理页的表格、搜索框和表单 |
| `static/style.css` | 页面布局、状态标签和按钮样式 |
| `static/app.js` | 发送请求、渲染列表、处理登记和借还操作 |
| `requirements.txt` | 本地运行所需的 Python 依赖 |

## 试一次器材登记

1. 展开 `POST /equipment`，点击 **Try it out**，填写以下 JSON，点击 **Execute**。

   ```json
   {
     "asset_code": "CAM-003",
     "name": "实验室相机",
     "category": "摄影器材"
   }
   ```

2. 返回 `201` 时，响应会带上数据库生成的 `id`。同一个 `asset_code` 再提交一次会得到 `409`。
3. 用 `GET /equipment` 查询器材列表，确认刚才登记的器材已经保存。

## 试一次借出和归还

1. 在 `GET /equipment` 的返回结果里记下要借的器材 `id`。
2. 执行 `POST /equipment/{equipment_id}/borrow`。把器材 `id` 填入 `equipment_id`，请求内容填 `{"borrower": "小林"}`。成功返回 `201` 和一条借用记录，记下记录的 `id`。
3. 归还前重复借同一件器材会返回 `409`。执行 `POST /loans/{loan_id}/return`，填入借用记录的 `id`，归还成功后会看到 `returned_at`。
4. 执行 `GET /equipment/{equipment_id}/loans` 查看这件器材的历史记录。归还后可以再次借出，每次借出都会生成新的记录。

[FastAPI 数据库教程](https://fastapi.tiangolo.com/tutorial/sql-databases/)
