"""Selenium flows against the short-lived, entirely synthetic demo site."""

import secrets
from pathlib import Path

import selenium
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.edge.service import Service
from selenium.webdriver.support import expected_conditions as ec
from selenium.webdriver.support.ui import Select, WebDriverWait


def exercise(url: str, out: Path, driver: Path | None) -> dict:
    opts = webdriver.EdgeOptions()
    for arg in ("--headless=new", "--window-size=1440,1040", "--lang=zh-CN",
                "--disable-background-networking", "--disable-sync", "--no-first-run"):
        opts.add_argument(arg)
    opts.add_experimental_option("prefs", {"credentials_enable_service": False,
                                          "profile.password_manager_enabled": False})
    service = Service(executable_path=str(driver.resolve())) if driver else Service()
    checks = []
    with webdriver.Edge(service=service, options=opts) as browser:
        wait = WebDriverWait(browser, timeout=12, poll_frequency=0.12)

        def visible(css):
            return wait.until(ec.visibility_of_element_located((By.CSS_SELECTOR, css)))

        def click(css):
            wait.until(ec.element_to_be_clickable((By.CSS_SELECTOR, css))).click()

        def button(text):
            wait.until(ec.element_to_be_clickable(
                (By.XPATH, f"//button[normalize-space(.)='{text}']"))).click()

        def exact(css, text):
            def check(d):
                return any(el.is_displayed() and el.text.strip() == text
                           for el in d.find_elements(By.CSS_SELECTOR, css))
            wait.until(check, f"未找到 {css} 对应的预期文字 {text}")

        def screenshot(name, detail):
            path = out / f"{len(checks) + 1:02}-{name}.png"
            if not browser.save_screenshot(str(path)):
                raise RuntimeError(f"无法保存 {path.name}")
            checks.append({"name": name, "file": path.name, "check": detail})
            print(f"PASS  {detail}", flush=True)

        def search(text):
            box = visible('input[type="search"]')
            box.send_keys(Keys.CONTROL, "a")
            box.send_keys(text, Keys.ENTER)
            visible('.browse[aria-busy="false"]')

        try:
            browser.get(url)
            exact(".result-count", "24")
            wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, ".job-card")) == 6)
            screenshot("discovery", "首页有 24 个示例岗位，每页显示 6 个")
            search("云帆 Java")
            exact("#job-detail h2", "Java 后端开发工程师")
            exact(".ring strong", "90%")
            wait.until(ec.text_to_be_present_in_element((By.CSS_SELECTOR, ".skills .missing"), "Docker"))
            screenshot("before", "示例简历匹配度为 90%，Docker 待确认")

            click('[title="收藏当前岗位"]')
            button("立即注册")
            visible('[autocomplete="username"]').send_keys("qa_" + secrets.token_hex(5))
            visible('[autocomplete="nickname"]').send_keys("小夏")
            visible('[autocomplete="new-password"]').send_keys(secrets.token_urlsafe(15))
            button("注册并登录")
            visible('[title="取消收藏"]')
            click('nav a[href="#/saved"]')
            exact("#job-detail h2", "Java 后端开发工程师")
            screenshot("saved", "访客收藏后注册，登录后能找到原岗位")

            click('nav a[href="#/resumes"]')
            button("从示例创建")
            visible("dialog textarea").send_keys(Keys.END, "负责 Docker 部署。尚未使用 Kubernetes。")
            click(".skill-hints summary")
            wait.until(ec.presence_of_element_located((By.CSS_SELECTOR, '[aria-label="确认技能 Docker"]')))
            if browser.find_elements(By.CSS_SELECTOR, '[aria-label="确认技能 Kubernetes"]'):
                raise AssertionError("否定表述不应被推荐")
            click('[aria-label="确认技能 Docker"]')
            button("加入已选技能（1）")
            wait.until(ec.text_to_be_present_in_element((By.CSS_SELECTOR, ".tag-editor"), "Docker"))
            screenshot("evidence", "识别亲自使用的 Docker，忽略否定表述中的 Kubernetes")
            button("保存并匹配")
            visible('select[aria-label="选择匹配简历"]')
            search("云帆 Java")
            exact("#job-detail h2", "Java 后端开发工程师")
            exact(".ring strong", "100%")
            screenshot("after", "保存技能后同一岗位的匹配度变为 100%")
            Select(visible('select[aria-label="选择匹配简历"]')).select_by_value("0")
            exact(".ring strong", "90%")
            screenshot("original", "切换回示例简历，原件仍为 90%")

            button("记录进度")
            Select(visible(".track-form select")).select_by_value("INTERVIEW")
            visible(".track-form input[list]").send_keys("后端一版")
            visible(".track-form textarea").send_keys("准备项目演示与接口测试记录")
            button("保存记录")
            exact(".track-action", "面试")
            click('nav a[href="#/applications"]')
            exact(".track-card h2", "Java 后端开发工程师")
            exact(".track-stage", "面试")
            exact(".track-note", "准备项目演示与接口测试记录")
            screenshot("tracking", "从岗位记录面试阶段、简历版本与跟进备注")
            button("更新进度")
            Select(visible(".track-form select")).select_by_value("CLOSED")
            if visible('.track-form [aria-label="下次跟进"]').is_enabled():
                raise AssertionError("结束时跟进日期仍可编辑")
            button("保存记录")
            exact(".track-stage", "已结束")
            browser.refresh()
            exact(".track-stage", "已结束")
            screenshot("closed", "结束后禁用跟进日，刷新仍保留记录")
            click(".track-footer .icon-btn")
            button("确认删除")
            exact(".empty-state h2", "还没有投递记录")
            click('nav a[href="#/saved"]')
            exact("#job-detail h2", "Java 后端开发工程师")
            exact(".track-action", "记录进度")
            visible('[title="取消收藏"]')
            screenshot("kept", "删除进度后，之前收藏的岗位仍在")
            click('nav a[href="#/"]')
            exact(".result-count", "24")
            search("xyznoresultfixture")
            exact(".empty-state h2", "没有符合条件的岗位")
            button("清空筛选")
            exact(".result-count", "24")
            click(".nickname")
            button("退出登录")
            visible(".signin")
            click('nav a[href="#/saved"]')
            exact(".empty-state h1", "我的收藏")
            if browser.find_elements(By.CSS_SELECTOR, ".job-card"):
                raise AssertionError("退出后仍能看到个人收藏")
            screenshot("logout", "空结果可以恢复，退出后收藏需重新登录")
        except Exception:
            if not browser.find_elements(By.CSS_SELECTOR, "input[type=password]"):
                browser.save_screenshot(str(out / "failure.png"))
            raise
        return {"version": selenium.__version__, "browser": browser.capabilities["browserName"],
                "browser_version": browser.capabilities["browserVersion"], "checks": checks}
