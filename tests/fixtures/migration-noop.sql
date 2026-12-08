-- eng-30-05 受守衛遷移演示：冪等 no-op（驗證 guard→apply 單一交易→一致性掃描 全鏈路）
SELECT count(*)>0 AS migration_gauged_ok FROM pg_tables WHERE schemaname='identity';
