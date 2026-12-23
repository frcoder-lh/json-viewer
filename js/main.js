var tree;
// 节点名称最多渲染的字符数：超长字符串只渲染前 N 个字符，完整内容可右键查看
var MAX_DISPLAY_LENGTH = 300;
// 右键详情弹窗最多渲染的字符数，避免超长内容卡死页面
var MAX_MODAL_LENGTH = 100000;
// 节点数不超过该值时默认全部展开，大树默认收起，避免渲染卡顿
var AUTO_EXPAND_LIMIT = 3000;
// 输入停止后延迟渲染，避免每敲一个字符就重建整棵树
var RENDER_DELAY = 300;
var setting = {
    encodeType: "utf-8", expandLevel: 0,
    view: {
        txtSelectedEnable: true, nameIsHTML: true, showTitle: false
    },
    callback: {
        onRightClick: zTreeOnRightClick
    }
};

document.body.addEventListener("drop", function (e) {
    e.preventDefault();
    openFile(e.dataTransfer.files[0]);
}, false);

$('#in').focus(function () {
    $(".tip").hide();
});

$('#in').blur(function () {
    if (!$('#in').text()) {
        $(".tip").show();
    }
});


$('#in').bind('input', scheduleRender);

var renderTimer = null;
var lastRenderedText = null;
var treeStats = {count: 0, maxLevel: 0};

function scheduleRender() {
    $(".tip").hide();
    if (renderTimer !== null) clearTimeout(renderTimer);
    renderTimer = setTimeout(function () {
        renderTimer = null;
        renderTree();
    }, RENDER_DELAY);
}

function renderTree() {
    var inText = $('#in').text();
    if (inText === lastRenderedText) return;
    lastRenderedText = inText;

    var outJson = getOutJson();
    $.fn.zTree.init($("#out"), setting, outJson);
    tree = $.fn.zTree.getZTreeObj("out");
    if (!tree) return;

    if (outJson) {
        treeStats = getTreeStats(outJson);
        if (treeStats.count <= AUTO_EXPAND_LIMIT) {
            tree.expandAll(true);
            setting.expandLevel = treeStats.maxLevel;
        } else {
            // 大树只默认展开根节点，避免一次性展开全部节点造成卡顿
            var rootNodes = tree.getNodes();
            if (rootNodes.length > 0) {
                tree.expandNode(rootNodes[0], true, false, false, true);
                setting.expandLevel = 1;
            } else {
                setting.expandLevel = 0;
            }
        }
    } else {
        treeStats = {count: 0, maxLevel: 0};
    }
    updateLayout();
}

$('#format').bind('click', function () {
    $("#in").text(JSON.stringify(getInJson(), null, "  "));
    scheduleRender();
});

$('#compress').bind('click', function () {
    $("#in").text(JSON.stringify(getInJson()));
    scheduleRender();
});

$('#zcompress').bind('click', function () {
    $("#in").text(JSON.stringify(JSON.stringify(getInJson())));
    scheduleRender();
});

$('#expandLevel').bind('click', function () {
    if (!tree) return;

    let nodes = tree.getNodesByFilter(node => node.level == setting.expandLevel);
    if (nodes.length == 0) return;

    if (nodes.map(node => tree.expandNode(node, true, false, false, true)).some(e => e != null)) {
        setting.expandLevel++;
    }
});

$('#collapseLevel').bind('click', function () {
    if (!tree) return;

    let nodes = tree.getNodesByFilter(node => node.level == setting.expandLevel - 1);
    if (nodes.length == 0) return;

    setting.expandLevel--;
    nodes.forEach(node => tree.expandNode(node, false, false, false, true));
});

$('#expandAll').bind('click', function () {
    if (!tree) return;
    tree.expandAll(true);
    setting.expandLevel = treeStats.maxLevel;
});

$('#collapseAll').bind('click', function () {
    if (!tree) return;
    tree.expandAll(false);
    setting.expandLevel = 0;
});


function openFile(file) {
    if (file == undefined) return;
    var reader = new FileReader();
    reader.onload = function () {
        var content = this.result.toString();
        if (content.indexOf('�') != -1) {
            if (confirm("文件编码错误，将进行自动修正。")) {
                switchEncode();
                alert("修正完毕，请重新上传！");
                return;
            }
        }
        $('#in').text(content);
        scheduleRender();
    };
    reader.readAsText(file, setting.encodeType);
}

function switchEncode() {
    setting.encodeType = setting.encodeType === "utf-8" ? "gbk" : "utf-8";
}

function getInJson() {
    var text = $('#in').text();
    text = text.replace(/(^[^\[{]*)|([^\]}]*$)/g, "");

    // 候选文本：原文 + 逐层去转义（兼容被转义一次或两次的日志文本）
    var candidates = [text];
    var unescaped = text;
    for (var i = 0; i < 2 && unescaped.indexOf('\\') != -1; i++) {
        unescaped = unescapeJsonText(unescaped);
        candidates.push(unescaped);
    }

    var j, value;

    // 1. 标准 JSON（最快路径）
    for (j = 0; j < candidates.length; j++) {
        value = strictJsonParse(candidates[j]);
        if (value !== null) return value;
    }

    // 2. 多个顶层值（逗号/换行分隔）补成数组
    for (j = 0; j < candidates.length; j++) {
        if (!hasMultipleValues(candidates[j])) continue;
        value = strictJsonParse(wrapArray(candidates[j]));
        if (value !== null) return value;
    }

    // 3. 多段对象/数组（NDJSON、连续多个对象，每段允许 JS 字面量）
    for (j = 0; j < candidates.length; j++) {
        value = parseJsonValues(candidates[j]);
        if (value !== null) return value;
    }

    // 4. 单个 JS 字面量（单引号、无引号 key、尾逗号、注释）
    for (j = 0; j < candidates.length; j++) {
        value = evalParse(candidates[j]);
        if (value !== null) return value;
    }

    // 5. Python 风格字面量：None / True / False
    if (/True|False|None/.test(text)) {
        for (j = 0; j < candidates.length; j++) {
            value = evalParse(convertPythonLiterals(candidates[j]));
            if (value !== null) return value;
        }
    }

    // 6. 兜底：补成数组
    return strictJsonParse(wrapArray(candidates[candidates.length - 1]));
}

function strictJsonParse(text) {
    try {
        return JSON.parse(text);
    } catch (e) {
        return null;
    }
}

function evalParse(text) {
    try {
        return (0, eval)("(" + text + ")");
    } catch (e) {
        return null;
    }
}

function wrapArray(text) {
    if (text[0] != '[') text = "[" + text;
    if (text[text.length - 1] != ']') text = text + "]";
    return text;
}

// 是否包含多个顶层值，如 "1,2,3"、"{...}{...}"、"{...},{...}"
function hasMultipleValues(text) {
    var len = text.length;
    var i = 0;
    while (i < len && /\s/.test(text[i])) i++;
    if (i >= len) return false;

    if (text[i] === '{' || text[i] === '[') {
        var end = findTopLevelEnd(text, i);
        if (end < 0) return false;
        for (var j = end; j < len; j++) {
            if (!/[\s,;]/.test(text[j])) return true;
        }
        return false;
    }

    var quote = "";
    var escaped = false;
    for (; i < len; i++) {
        var c = text[i];
        if (quote) {
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === quote) quote = "";
        } else if (c === '"' || c === "'") {
            quote = c;
        } else if (c === ',') {
            return true;
        }
    }
    return false;
}

// 返回从 start（{ 或 [）开始的顶层值的结束下标（不含），未闭合返回 -1
function findTopLevelEnd(text, start) {
    var depth = 0;
    var quote = "";
    var escaped = false;
    for (var i = start; i < text.length; i++) {
        var c = text[i];
        if (quote) {
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === quote) quote = "";
            continue;
        }
        if (c === '"' || c === "'") {
            quote = c;
        } else if (c === '{' || c === '[') {
            depth++;
        } else if (c === '}' || c === ']') {
            depth--;
            if (depth === 0) return i + 1;
        }
    }
    return -1;
}

function str2json(text) {
    var value = strictJsonParse(text);
    return value !== null ? value : evalParse(text);
}

// 还原被转义的 JSON 文本（如日志里 \"{...}\" 这种形式），替代原先嵌套 eval 的做法
function unescapeJsonText(text) {
    return text.replace(/\\(u[0-9a-fA-F]{4}|.)/g, function (match, esc) {
        if (esc.length > 1) return String.fromCharCode(parseInt(esc.slice(1), 16));
        switch (esc) {
            case 'n':
                return '\n';
            case 'r':
                return '\r';
            case 't':
                return '\t';
            case 'b':
                return '\b';
            case 'f':
                return '\f';
            case 'v':
                return '\v';
            case '0':
                return '\0';
            case '\\':
                return '\\';
            case '/':
                return '/';
            default:
                return esc;
        }
    });
}

// 解析多段拼接的 JSON：NDJSON（每行一个对象）、行间逗号分隔、连续多个对象/数组
function parseJsonValues(text) {
    var values = [];
    var i = 0;
    var len = text.length;
    while (i < len) {
        var c = text[i];
        if (/\s|,|;/.test(c)) {
            i++;
            continue;
        }
        if (c !== '{' && c !== '[') return null;

        var start = i;
        var depth = 0;
        var quote = "";
        var escaped = false;
        for (; i < len; i++) {
            c = text[i];
            if (quote) {
                if (escaped) escaped = false;
                else if (c === '\\') escaped = true;
                else if (c === quote) quote = "";
                continue;
            }
            if (c === '"' || c === "'") {
                quote = c;
            } else if (c === '{' || c === '[') {
                depth++;
            } else if (c === '}' || c === ']') {
                depth--;
                if (depth === 0) {
                    i++;
                    break;
                }
            }
        }
        if (depth !== 0 || quote) return null;

        var value = str2json(text.slice(start, i));
        if (value == null) return null;
        values.push(value);
    }
    return values.length > 1 ? values : null;
}

// 把 Python 风格字面量 True/False/None 转成 JSON 的 true/false/null（字符串内容不替换）
function convertPythonLiterals(text) {
    var result = "";
    var quote = "";
    var escaped = false;
    var i = 0;
    var len = text.length;
    while (i < len) {
        var c = text[i];
        if (quote) {
            result += c;
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === quote) quote = "";
            i++;
            continue;
        }
        if (c === '"' || c === "'") {
            quote = c;
            result += c;
            i++;
            continue;
        }
        if (/[A-Za-z_$]/.test(c)) {
            var start = i;
            while (i < len && /[\w$]/.test(text[i])) i++;
            var word = text.slice(start, i);
            if (word === 'True') result += 'true';
            else if (word === 'False') result += 'false';
            else if (word === 'None') result += 'null';
            else result += word;
            continue;
        }
        result += c;
        i++;
    }
    return result;
}

function parseJson(inJson, outJson) {


    for (let key in inJson) {
        if (inJson instanceof Array) {
            if (inJson[key] instanceof Object) {
                let item = createNode('[' + key + ']', []);
                parseJson(inJson[key], item);
                outJson.children.push(item);
            } else {
                outJson.children.push(createNode(key, inJson[key]));
            }
        } else if (inJson[key] instanceof Object) {
            let item = createNode(key, []);
            parseJson(inJson[key], item);
            outJson.children.push(item);
        } else {
            outJson.children.push(createNode(key, inJson[key]));
        }
    }
}

function getOutJson() {
    let inJson = getInJson();
    if (!inJson) return null;

    let outJson = createNode("JSON", []);
    parseJson(inJson, outJson);
    return outJson;
}

function createNode(key, value, encodeFlag, quoteFlag) {
    var encode = encodeFlag == true || encodeFlag == null;
    // originalKey/originalValue 保存完整内容（用于搜索和右键查看），name 只渲染截断后的内容
    var fullKey = encode ? htmlEncode(key) : key;
    var displayKey = encode ? htmlEncode(truncateText(key, MAX_DISPLAY_LENGTH)) : key;

    if (value instanceof Array) {
        return {
            originalKey: fullKey,
            originalValue: value,
            name: '<span class="name">' + displayKey + '</span> ',
            children: value
        };
    }

    if (typeof value === 'string' && (quoteFlag == true || quoteFlag == null)) value = '"' + value + '"';
    var fullValue = encode ? htmlEncode(value) : value;
    var displayValue = encode ? htmlEncode(truncateText(value, MAX_DISPLAY_LENGTH)) : value;
    return {
        originalKey: fullKey,
        originalValue: fullValue,
        name: '<span class="name">' + displayKey + '</span>: ' + displayValue
    };
}

function truncateText(value, limit) {
    if (typeof value !== 'string' || value.length <= limit) return value;
    return value.substring(0, limit) + '…';
}

function htmlEncode(value) {
    return String(value).replace(/[&<>]/g, function (c) {
        return c === '&' ? '&amp;' : (c === '<' ? '&lt;' : '&gt;');
    });
}

// 统计节点数和最大层级，用于决定默认展开策略
function getTreeStats(node) {
    var stats = {count: 1, maxLevel: 0};
    if (node.children) {
        for (var i = 0; i < node.children.length; i++) {
            var childStats = getTreeStats(node.children[i]);
            stats.count += childStats.count;
            if (childStats.maxLevel + 1 > stats.maxLevel) stats.maxLevel = childStats.maxLevel + 1;
        }
    }
    return stats;
}

function htmlDecode(value) {
    return $('<div/>').html(value).text();
}

(function fuzzySearch() {

    function highlight(text, rex) {
        return text.replace(rex, function (originalText) {
            return '<span class="searchTarget">' + originalText + '</span>';
        });
    }

    function ztreeFilter(zTreeObj, _keywords) {
        if (!_keywords) {
            _keywords = "";
        }

        if (_keywords.length == 0) {
            // 无关键字：还原节点名称并显示全部节点，避免对每个节点重复 updateNode/expandNode
            zTreeObj.getNodesByFilter(function (node) {
                if (node.oldname != null) {
                    node.name = node.oldname;
                    node.oldname = null;
                    zTreeObj.updateNode(node);
                }
                zTreeObj.showNode(node);
                return false;
            });
            zTreeObj.expandAll(true);
            return;
        }

        var rexTest = new RegExp(_keywords, "i");
        var rexGlobal = new RegExp(_keywords, "gi");

        var filterFunc = function (node) {
            var originalKey = node.originalKey || "";
            var originalValue = node.originalValue;
            var isArray = originalValue instanceof Array;

            var keyHit = rexTest.test(originalKey);
            var valueHit = !isArray && originalValue != null && rexTest.test(String(originalValue));
            if (!keyHit && !valueHit) {
                zTreeObj.hideNode(node);
                return false;
            }

            // 只在截断后的文本上做高亮，超长字符串不会拖慢搜索
            var name = createNode(
                highlight(truncateText(originalKey, MAX_DISPLAY_LENGTH), rexGlobal),
                isArray ? originalValue : highlight(truncateText(String(originalValue), MAX_DISPLAY_LENGTH), rexGlobal),
                false, false
            ).name;

            if (node.name !== name) {
                if (node.oldname == null) node.oldname = node.name;
                node.name = name;
                zTreeObj.updateNode(node);
            }
            zTreeObj.showNode(node);
            return true;
        };

        var nodesShow = zTreeObj.getNodesByFilter(filterFunc);
        processShowNodes(nodesShow, _keywords);
    }

    function processShowNodes(nodesShow, _keywords) {
        if (!nodesShow || nodesShow.length == 0 || _keywords.length == 0) return;

        $.each(nodesShow, function (n, obj) {
            var parent = obj.getParentNode();
            while (parent) {
                if (parent.isHidden) tree.showNode(parent);
                if (!parent.open) tree.expandNode(parent, true, false, false, true);
                parent = parent.getParentNode();
            }
        });
    }

    var lastKeyword = "";
    $("#fuzzySearch").bind("input", debounce(function () {
        if (!tree) return;
        var _keywords = $("#fuzzySearch").val();
        if (lastKeyword === _keywords) return;
        ztreeFilter(tree, _keywords);
        lastKeyword = _keywords;
        updateLayout();
    }, 500));

})();


$("#gotoTop").click(function () {
    $('html,body').animate({scrollTop: '0px'}, 'normal');
});

var gotoTopVisible = false;
var lastWindowWidth = -1;
var lastWindowHeight = -1;
var NARROW_LAYOUT_WIDTH = 720;

// 只在窗口尺寸变化时重新计算布局，滚动时仅切换按钮显隐，避免大树下反复触发布局
function updateLayout() {
    var windowWidth = $(window).width();
    var windowHeight = $(window).height();
    if (windowHeight !== lastWindowHeight) {
        lastWindowHeight = windowHeight;
        $("#container").css('min-height', Math.max(0, windowHeight - 40));
    }
    if (windowWidth !== lastWindowWidth) {
        lastWindowWidth = windowWidth;
        if (windowWidth <= NARROW_LAYOUT_WIDTH) {
            // 窄屏为上下布局，回到顶部按钮水平居中
            $("#gotoTop").css({left: Math.max(0, (windowWidth - 40) / 2)});
        } else {
            $("#gotoTop").offset({left: $("#middle").offset().left - 19.5});
        }
    }
    showGotoTop();
}

function showGotoTop() {
    var shouldShow = $(window).scrollTop() > 50;
    if (shouldShow === gotoTopVisible) return;
    gotoTopVisible = shouldShow;
    if (shouldShow) {
        $("#gotoTop").stop(true, true).fadeIn(500);
    } else {
        $("#gotoTop").stop(true, true).fadeOut(500);
    }
}

$(window).scroll(showGotoTop);
$(window).resize(updateLayout);
updateLayout();

function zTreeOnRightClick(event, treeId, treeNode) {
    if (!treeNode || treeNode.isParent) return;
    $("#modalTitle").html(treeNode.getPath().map(a => a.originalKey).join(" > "));

    var content = treeNode.originalValue;
    if (typeof content === 'string' && content.length > MAX_MODAL_LENGTH) {
        content = content.substring(0, MAX_MODAL_LENGTH) +
            '<div class="modal-tip">内容过长，仅显示前 ' + MAX_MODAL_LENGTH + ' 个字符</div>';
    }
    $("#modalContent").html(content);
    $("#detailModal").css('display', 'flex');
    selectText("modalContent");
};

$(".modal-dialog ").click(function (e) {
    e.stopPropagation();
});
$("#detailModal").click(function () {
    $("#detailModal").hide();
});

function selectText(element) {
    let text = document.getElementById(element);
    if (document.body.createTextRange) {
        let range = document.body.createTextRange();
        range.moveToElementText(text);
        range.select();
    } else if (window.getSelection) {
        let selection = window.getSelection();
        let range = document.createRange();
        range.selectNodeContents(text);
        selection.removeAllRanges();
        selection.addRange(range);
    }
}

function debounce(fn, wait = 100) {
    var timeout = null;
    return function () {
        if (timeout !== null)
            clearTimeout(timeout);
        timeout = setTimeout(fn, wait);
    }
}

function throttle(func, delay = 100) {
    var timer = null;
    var startTime = Date.now();
    return function () {
        var curTime = Date.now();
        var remaining = delay - (curTime - startTime);
        var context = this;
        var args = arguments;
        clearTimeout(timer);
        if (remaining <= 0) {
            func.apply(context, args);
            startTime = Date.now();
        } else {
            timer = setTimeout(func, remaining);
        }
    }
}

// 注册 Service Worker，支持离线打开和安装为 Web App（需 https 或 localhost）
if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function (e) {
            console.warn('Service Worker 注册失败：', e);
        });
    });
}