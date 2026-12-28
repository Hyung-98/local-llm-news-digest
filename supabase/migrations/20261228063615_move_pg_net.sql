-- pg_net은 스키마를 옮길 수 없어 다시 설치한다. 함수는 그대로 net 스키마에 생긴다.
drop extension if exists pg_net;
create extension pg_net with schema extensions;
