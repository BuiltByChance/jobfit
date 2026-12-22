"""Describe repeated text inside already displayed rankings without refilling them."""

from collections import defaultdict

from .prepare import body_key


def repeated_bodies(index, checked, numbers) -> list[list[list[int]]]:
    """Group within each query. Never export text fingerprints or company names."""
    result = []
    for t in checked:
        groups = defaultdict(list)
        for key in t["grades"]:
            i = index.ordinals[key]
            job = index.jobs[i]
            if job.duties.strip() or job.requirements.strip():
                groups[body_key(job, company=False)].append(numbers[i])
        result.append(sorted(sorted(group) for group in groups.values() if len(group) > 1))
    return result


def _representatives(groups, grades):
    if not isinstance(groups, list):
        raise ValueError("重复正文分组应为列表")
    representatives = {}
    for group in groups:
        if not isinstance(group, list) or len(group) < 2:
            raise ValueError("同一正文分组至少包含两个行号")
        for i in group:
            if type(i) is not int or i not in grades or i in representatives:
                raise ValueError("同一查询的正文行号无效、越界或重复")
            representatives[i] = group[0]
    return representatives


def body_audit(topics, groups, rows, models):
    if not isinstance(groups, list) or len(topics) != len(groups):
        raise ValueError("重复正文分组与查询数量不符")
    totals = {m: defaultdict(int) for m in models}
    all_topics = []
    for topic, partition, row in zip(topics, groups, rows, strict=True):
        grades = dict(topic["grades"])
        group_of = _representatives(partition, grades)
        result = {
            "groups": [[i + 1 for i in ids] for ids in partition],
            "conflicts": sum(len({grades[i] for i in ids}) > 1 for ids in partition),
            "distinct": len(grades) - len(group_of) + len(partition),
        }
        for model in models:
            # Count distinct texts represented at each threshold in this ranking.
            # A different copy's grade can never change which positions qualify.
            ids = [hit["doc"] - 1 for hit in row[model]["hits"]]
            counts = {}
            for threshold, key in enumerate(("all", "relevant", "high")):
                included = [i for i in ids if grades[i] >= threshold]
                counts[key] = len(included)
                counts[key + "_bodies"] = len({group_of.get(i, i) for i in included})
            result[model] = counts
            for key, value in counts.items():
                totals[model][key] += value
        all_topics.append(result)
    return {"distinct": sum(t["distinct"] for t in all_topics),
            "groups": sum(len(t["groups"]) for t in all_topics),
            "conflicts": sum(t["conflicts"] for t in all_topics),
            "by_topic": all_topics, "totals": {m: dict(c) for m, c in totals.items()}}
