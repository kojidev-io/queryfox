use serde_json::json;

use super::*;
use Engine::{Mysql as MY, Postgres as PG};

fn columns(spec: &[(&str, &str, bool)]) -> Vec<Column> {
    spec.iter().map(|(n, k, p)| Column { name: n.to_string(), kind: k.to_string(), primary_key: *p }).collect()
}

fn usual() -> Vec<Column> {
    columns(&[("id", "bigint", true), ("name", "varchar(20)", false), ("note", "text", false)])
}

fn changes(value: serde_json::Value) -> Vec<Change> {
    serde_json::from_value(value).unwrap()
}

fn browse<'a>(filters: &'a [Filter], sort: Option<&'a str>) -> Browse<'a> {
    Browse { filters, condition: "", sort, descending: true, limit: 100, offset: 0 }
}

#[test]
fn filter_values_cannot_leave_their_place() {
    let filters = [Filter { column: "name".into(), op: Op::Eq, value: "x'; DROP TABLE t; --".into() }];
    let pg = plan_browse(PG, "s", "t", &usual(), &browse(&filters, None)).unwrap();
    assert_eq!(pg.sql, r#"SELECT * FROM "s"."t" WHERE "name" = 'x''; DROP TABLE t; --' ORDER BY "id" LIMIT 101 OFFSET 0"#);
    let my = plan_browse(MY, "s", "t", &usual(), &browse(&filters, None)).unwrap();
    assert!(!my.sql.contains("DROP"));
    assert_eq!(my.params, ["x'; DROP TABLE t; --"]);
}

#[test]
fn escapes_like_wildcards_and_sorts_by_the_key_last() {
    let filters = [Filter { column: "name".into(), op: Op::Contains, value: "50%_".into() }];
    let out = plan_browse(MY, "s", "t", &usual(), &browse(&filters, Some("name"))).unwrap();
    assert_eq!(out.params, ["%50\\%\\_%"]);
    assert!(out.sql.contains("ORDER BY `name` DESC, `id` LIMIT"));
    assert!(plan_browse(PG, "s", "t", &usual(), &browse(&[], Some("nope"))).is_err());
}

#[test]
fn sorting_by_part_of_the_key_turns_the_whole_key() {
    let keys = columns(&[("a", "int", true), ("b", "int", true)]);
    let out = plan_browse(PG, "s", "t", &keys, &browse(&[], Some("a"))).unwrap();
    assert!(out.sql.contains(r#"ORDER BY "a" DESC, "b" DESC LIMIT"#));
}

#[test]
fn counts_with_the_same_filters_as_the_page() {
    let filters = [Filter { column: "name".into(), op: Op::Eq, value: "a".into() }];
    let pg = plan_count(PG, "s", "t", &usual(), &filters, "").unwrap();
    assert_eq!(pg.sql, r#"SELECT COUNT(*) FROM "s"."t" WHERE "name" = 'a'"#);
    let my = plan_count(MY, "s", "t", &usual(), &[], "").unwrap();
    assert_eq!(my.sql, "SELECT COUNT(*) FROM `s`.`t`");
}

#[test]
fn large_mysql_keys_stay_numbers() {
    let out = plan_changes(MY, "s", "t", &usual(), &changes(json!([{ "op": "delete", "key": { "id": "9007199254740993" } }]))).unwrap();
    assert_eq!(out[0].sql, "DELETE FROM `s`.`t` WHERE `id` = 9007199254740993");
    let odd = plan_changes(MY, "s", "t", &usual(), &changes(json!([{ "op": "delete", "key": { "id": "1 OR 1=1" } }]))).unwrap();
    assert_eq!(odd[0].sql, "DELETE FROM `s`.`t` WHERE `id` = ?");
}

#[test]
fn builds_updates_and_inserts() {
    let out = plan_changes(
        PG,
        "s",
        "t",
        &usual(),
        &changes(json!([
            { "op": "update", "key": { "id": 7 }, "set": { "name": "Budi", "note": null } },
            { "op": "insert", "values": {} },
        ])),
    )
    .unwrap();
    assert_eq!(out[0].sql, r#"UPDATE "s"."t" SET "name" = 'Budi', "note" = NULL WHERE "id" = '7'"#);
    assert_eq!(out[1].sql, r#"INSERT INTO "s"."t" DEFAULT VALUES"#);
}

#[test]
fn rejects_unsafe_changes() {
    for change in [
        json!({ "op": "update", "key": { "id": 1 }, "set": { "nope": 1 } }),
        json!({ "op": "insert", "values": { "id\" ; --": 1 } }),
        json!({ "op": "delete", "key": {} }),
        json!({ "op": "delete", "key": { "id": 1, "name": "x" } }),
        json!({ "op": "delete", "key": { "id": null } }),
        json!({ "op": "update", "key": { "id": 1 }, "set": {} }),
    ] {
        assert!(plan_changes(PG, "s", "t", &usual(), &changes(json!([change]))).is_err(), "{change}");
    }
    let keyless = columns(&[("name", "text", false)]);
    assert!(plan_changes(PG, "s", "t", &keyless, &changes(json!([{ "op": "delete", "key": { "name": "x" } }]))).is_err());
    assert!(plan_changes(PG, "s", "t", &keyless, &changes(json!([{ "op": "insert", "values": { "name": "x" } }]))).is_ok());
}

#[test]
fn a_typed_condition_stays_a_condition() {
    let count = |condition: &str, engine| plan_count(engine, "s", "t", &usual(), &[], condition);
    for engine in [PG, MY] {
        let plan = count("name = 'a)' OR id > 1 -- note", engine).unwrap();
        assert!(plan.sql.ends_with("WHERE (name = 'a)' OR id > 1 -- note\n)"), "{}", plan.sql);
        for bad in ["1=1) UNION SELECT 1 FROM x WHERE (1=1", "1=1; DELETE FROM t", "id = ?", "(id = 1", "id = 1))(("] {
            assert!(count(bad, engine).is_err(), "{bad}");
        }
    }
    assert!(count("1 /*! ) */", MY).is_err());
    assert!(!count("   ", PG).unwrap().sql.contains("WHERE"));
}
