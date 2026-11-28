export function requiredPassword(name) {
  const value = process.env[name];
  if (!value || value.length < 6) {
    console.error(`Supply ${name} from the project secret vault (at least 6 characters).`);
    process.exit(2);
  }
  return value;
}

export function adminPassword() {
  if (process.argv.length > 2) {
    console.error('Run the command without arguments and supply ADMIN_PASSWORD from the project secret vault.');
    process.exit(2);
  }
  return requiredPassword('ADMIN_PASSWORD');
}
